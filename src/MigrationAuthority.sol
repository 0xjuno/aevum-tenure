// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title MigrationAuthority
/// @notice Moves an existing ECDSA admin key to a hybrid (ECDSA + ML-DSA-65) policy without moving funds.
/// Follows the migration order in QDay's PQC roadmap (register an ML-DSA credential, hybrid policy, rotate or
/// revoke later) and uses its planned function names, with three additions for accounts that already run money:
/// - Commit first. A credential is committed by hash from the ECDSA account, can only be registered after a time
///   lock and within a reveal window, and the earliest live commit wins. Someone who derives the ECDSA key after
///   the commit (Q-Day) cannot register ahead of the owner.
/// - Registration turns the hybrid policy on in the same transaction, so there is no moment where a credential
///   exists while ECDSA alone still controls money. Anyone may submit a registration (commit and proof of
///   possession authenticate it), so the owner does not depend on landing a transaction from its exposed EOA.
/// - Revocation places the owner's next commit in the same transaction, so a revoke never reopens the race.
/// - Hybrid actions can be relayed: the ECDSA half is either the transaction sender or an ECDSA signature in
///   calldata over the same digest, and every hybrid signature carries a deadline. Whoever also holds the ECDSA
///   key can neither censor the owner's signed actions nor keep one and land it much later.
///
/// ML-DSA-65 signatures are checked by an external verifier contract (eth-act/ml-dsa-fv v3, unmodified,
/// Apache-2.0): calldata = publicKey (1952) || signature (3309) || message, empty context string,
/// returns one word, 1 if valid.
contract MigrationAuthority {
    uint256 public constant PK_LEN = 1952;
    uint256 public constant SIG_LEN = 3309;
    bytes32 public constant DOMAIN_TAG = keccak256("PayrollKeyMigration.MigrationAuthority.v2");
    uint256 public constant MAX_OPEN_COMMITS = 16;
    uint64 public constant MAX_WINDOW = 3650 days;

    /// LEGACY_OPEN: no credential, no live commit. ECDSA alone acts at once (the risky state).
    /// LEGACY_GUARDED: no credential yet, a live commit waits. ECDSA alone still operates the vault, but changes
    ///   to where money goes are queued and die when a credential is registered.
    /// HYBRID: credential registered. Every admin action needs ECDSA and ML-DSA-65 together.
    /// FROZEN: the credential was revoked; the owner's next commit waits. Admin actions are refused until it
    ///   registers. Scheduled pay keeps running on existing sessions.
    enum Mode {
        LEGACY_OPEN,
        LEGACY_GUARDED,
        HYBRID,
        FROZEN
    }

    /// The ML-DSA-65 half of a hybrid action, its deadline, and (when someone else submits it) the ECDSA half.
    struct Hybrid {
        bytes publicKey;
        bytes sig;
        uint64 deadline;
        bytes ecdsaSig;
    }

    struct Commit {
        bytes32 commitment; // keccak256(abi.encode(account, keccak256(publicKey), salt))
        uint64 at;
    }

    struct Account {
        bytes32 credential; // keccak256 of the registered ML-DSA-65 public key, zero if none
        bool hybrid; // set at the first registration and never cleared
        uint64 epoch; // bumps on register, rotate, revoke; kills queued ECDSA-only actions
        uint64 voidBelow; // commits with index below this are void
        uint64 registeredAt;
        uint256 nonce; // hybrid signature nonce
    }

    address public immutable verifier;
    uint64 public immutable timelock; // seconds between commit and earliest registration (30 days in production)
    uint64 public immutable revealWindow; // seconds after the time lock in which a commit can be revealed

    mapping(address => Account) internal accounts;
    mapping(address => Commit[]) internal commitsOf;

    event CredentialCommitted(address indexed account, uint256 indexed index, bytes32 commitment, uint64 revealAfter, uint64 expiresAt);
    event CredentialRegistered(address indexed account, uint256 indexed index, bytes32 pkHash, uint64 epoch, address submitter);
    event CommitVoided(address indexed account, uint256 indexed index, bytes32 commitment);
    event CredentialRotated(address indexed account, bytes32 oldPkHash, bytes32 newPkHash, uint64 epoch);
    event CredentialRevoked(address indexed account, bytes32 pkHash, uint64 epoch, uint256 nextCommitIndex);
    event HybridVerified(address indexed account, address indexed consumer, bytes32 actionHash, uint256 nonce);

    error CredentialExists();
    error NoCredential();
    error BadCommitIndex();
    error CommitMismatch();
    error CommitVoid();
    error TimelockActive(uint64 revealAfter);
    error CommitExpired(uint64 expiredAt);
    error EarlierCommitPending(uint256 index);
    error BadKeyLength();
    error KeyMismatch();
    error BadSignature();
    error EmptyCommitment();
    error TooManyCommits();
    error Expired(uint64 deadline);
    error BadEcdsaSignature();

    constructor(address verifier_, uint64 timelock_, uint64 revealWindow_) {
        require(verifier_.code.length > 0, "verifier has no code");
        require(timelock_ > 0 && revealWindow_ > 0, "zero window");
        require(timelock_ <= MAX_WINDOW && revealWindow_ <= MAX_WINDOW, "window too long");
        verifier = verifier_;
        timelock = timelock_;
        revealWindow = revealWindow_;
    }

    /// @notice Commit to a future ML-DSA-65 credential. Sent by the ECDSA account itself, before its key is at
    /// risk. Only while no credential is registered.
    function commitPQCCredential(bytes32 commitment) external returns (uint256 index) {
        if (accounts[msg.sender].credential != bytes32(0)) revert CredentialExists();
        index = _push(msg.sender, commitment);
    }

    /// @notice Reveal a commit and register its credential; the account is hybrid from this transaction on.
    /// Anyone may submit it. Needs: the commit's time lock is over, its reveal window is open, no earlier commit of
    /// the account is still live, and an ML-DSA-65 signature by the new key over a digest bound to this commit.
    function registerPQCCredential(address account, uint256 index, bytes calldata publicKey, bytes32 salt, bytes calldata popSig) external {
        Account storage a = accounts[account];
        if (a.credential != bytes32(0)) revert CredentialExists();
        Commit[] storage cs = commitsOf[account];
        if (index >= cs.length) revert BadCommitIndex();
        if (index < a.voidBelow) revert CommitVoid();
        if (publicKey.length != PK_LEN) revert BadKeyLength();
        bytes32 pkHash = keccak256(publicKey);
        Commit memory c = cs[index];
        if (c.commitment != commitmentFor(account, pkHash, salt)) revert CommitMismatch();
        uint64 revealAfter = c.at + timelock;
        if (block.timestamp < revealAfter) revert TimelockActive(revealAfter);
        if (block.timestamp > revealAfter + revealWindow) revert CommitExpired(revealAfter + revealWindow);
        for (uint256 j = a.voidBelow; j < index; j++) {
            if (block.timestamp <= cs[j].at + timelock + revealWindow) revert EarlierCommitPending(j);
        }
        if (!_mldsa(publicKey, registrationDigest(account, pkHash, c.commitment, a.epoch), popSig)) revert BadSignature();

        uint256 from = a.voidBelow;
        a.voidBelow = uint64(cs.length);
        a.credential = pkHash;
        a.hybrid = true;
        a.registeredAt = uint64(block.timestamp);
        a.epoch += 1;
        emit CredentialRegistered(account, index, pkHash, a.epoch, msg.sender);
        for (uint256 j = from; j < cs.length; j++) {
            if (j != index) emit CommitVoided(account, j, cs[j].commitment);
        }
    }

    /// @notice Replace the credential. The old and the new key both sign the same digest, and the tx comes from
    /// the ECDSA account.
    function rotatePQCCredential(address account, Hybrid calldata h, bytes calldata newPk, bytes calldata newSig) external {
        Account storage a = accounts[account];
        if (a.credential == bytes32(0)) revert NoCredential();
        if (newPk.length != PK_LEN) revert BadKeyLength();
        bytes32 newHash = keccak256(newPk);
        bytes32 actionHash = keccak256(abi.encode("rotatePQCCredential", newHash));
        bytes32 digest = hybridDigest(account, address(this), actionHash, a.nonce, h.deadline);
        if (!_mldsa(newPk, digest, newSig)) revert BadSignature();
        _checkHybrid(account, address(this), actionHash, h, msg.sender == account);
        bytes32 oldHash = a.credential;
        a.credential = newHash;
        a.epoch += 1;
        emit CredentialRotated(account, oldHash, newHash, a.epoch);
    }

    /// @notice Revoke the credential (hybrid-signed) and place the owner's next commit in the same transaction.
    /// Every older commit is void, the new one is the earliest, and the account stays FROZEN until it registers.
    function revokePQCCredential(address account, Hybrid calldata h, bytes32 nextCommitment) external {
        Account storage a = accounts[account];
        if (a.credential == bytes32(0)) revert NoCredential();
        _checkHybrid(account, address(this), keccak256(abi.encode("revokePQCCredential", nextCommitment)), h, msg.sender == account);
        bytes32 old = a.credential;
        a.credential = bytes32(0);
        a.voidBelow = uint64(commitsOf[account].length);
        a.epoch += 1;
        uint256 idx = _push(account, nextCommitment);
        emit CredentialRevoked(account, old, a.epoch, idx);
    }

    /// @notice Called by a consumer contract (the payroll vault). `senderIsAccount` is the consumer's own check that
    /// its tx sender is `account`; if false, `h.ecdsaSig` must be the account's ECDSA signature over the digest.
    /// The digest binds the consumer address, so a signature made for one vault cannot be used on another; the
    /// nonce makes it single use and the deadline bounds when it can land.
    function verifyHybrid(address account, bytes32 actionHash, Hybrid calldata h, bool senderIsAccount) external {
        _checkHybrid(account, msg.sender, actionHash, h, senderIsAccount);
    }

    function modeOf(address account) public view returns (Mode) {
        Account storage a = accounts[account];
        if (a.credential != bytes32(0)) return Mode.HYBRID;
        if (a.hybrid) return Mode.FROZEN;
        return liveCommitIndex(account) == type(uint256).max ? Mode.LEGACY_OPEN : Mode.LEGACY_GUARDED;
    }

    /// @notice Earliest commit that is neither void nor expired, or type(uint256).max if none.
    function liveCommitIndex(address account) public view returns (uint256) {
        Account storage a = accounts[account];
        if (a.credential != bytes32(0)) return type(uint256).max;
        Commit[] storage cs = commitsOf[account];
        for (uint256 j = a.voidBelow; j < cs.length; j++) {
            if (block.timestamp <= cs[j].at + timelock + revealWindow) return j;
        }
        return type(uint256).max;
    }

    /// @notice How long an ECDSA-only money-route change waits while a commit is live: one second more than a
    /// commit's whole life, so a change queued after the owner's commit cannot mature while that commit can still
    /// register, and registration (which moves the epoch) kills it.
    function guardDelay() public view returns (uint64) {
        return timelock + revealWindow + 1;
    }

    function epochOf(address account) external view returns (uint64) {
        return accounts[account].epoch;
    }

    function nonceOf(address account) external view returns (uint256) {
        return accounts[account].nonce;
    }

    function accountOf(address account) external view returns (Account memory) {
        return accounts[account];
    }

    function commitCount(address account) external view returns (uint256) {
        return commitsOf[account].length;
    }

    function commitAt(address account, uint256 index) external view returns (Commit memory) {
        return commitsOf[account][index];
    }

    function commitmentFor(address account, bytes32 pkHash, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(account, pkHash, salt));
    }

    /// @notice What the new key signs to prove possession: bound to this chain and contract, the account, the
    /// key, the exact commit and the account epoch, so an old proof cannot be replayed after a revoke.
    function registrationDigest(address account, bytes32 pkHash, bytes32 commitment, uint64 epoch) public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TAG, block.chainid, address(this), "registerPQCCredential", account, pkHash, commitment, epoch));
    }

    function hybridDigest(address account, address consumer, bytes32 actionHash, uint256 nonce, uint64 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TAG, block.chainid, address(this), consumer, account, actionHash, nonce, deadline));
    }

    function _push(address account, bytes32 commitment) internal returns (uint256 index) {
        if (commitment == bytes32(0)) revert EmptyCommitment();
        Account storage a = accounts[account];
        Commit[] storage cs = commitsOf[account];
        // Drop expired commits at the front so every loop over open commits stays under MAX_OPEN_COMMITS.
        uint256 v = a.voidBelow;
        while (v < cs.length && block.timestamp > cs[v].at + timelock + revealWindow) v++;
        // forge-lint: disable-next-line(unsafe-typecast)
        a.voidBelow = uint64(v);
        if (cs.length - v >= MAX_OPEN_COMMITS) revert TooManyCommits();
        index = cs.length;
        cs.push(Commit(commitment, uint64(block.timestamp)));
        emit CredentialCommitted(account, index, commitment, uint64(block.timestamp) + timelock, uint64(block.timestamp) + timelock + revealWindow);
    }

    function _checkHybrid(address account, address consumer, bytes32 actionHash, Hybrid calldata h, bool senderIsAccount) internal {
        Account storage a = accounts[account];
        if (a.credential == bytes32(0)) revert NoCredential();
        if (block.timestamp > h.deadline) revert Expired(h.deadline);
        if (h.publicKey.length != PK_LEN) revert BadKeyLength();
        if (keccak256(h.publicKey) != a.credential) revert KeyMismatch();
        uint256 nonce = a.nonce;
        bytes32 digest = hybridDigest(account, consumer, actionHash, nonce, h.deadline);
        if (!senderIsAccount && _recover(digest, h.ecdsaSig) != account) revert BadEcdsaSignature();
        if (!_mldsa(h.publicKey, digest, h.sig)) revert BadSignature();
        a.nonce = nonce + 1;
        emit HybridVerified(account, consumer, actionHash, nonce);
    }

    /// EIP-191 personal-sign recovery over the 32-byte digest; low-s only, 65-byte r || s || v.
    function _recover(bytes32 digest, bytes calldata sig65) internal pure returns (address) {
        if (sig65.length != 65) return address(0);
        bytes32 r = bytes32(sig65[0:32]);
        bytes32 sv = bytes32(sig65[32:64]);
        uint8 v = uint8(sig65[64]);
        if (uint256(sv) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        if (v != 27 && v != 28) return address(0);
        return ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest)), v, r, sv);
    }

    function _mldsa(bytes calldata publicKey, bytes32 digest, bytes calldata sig) internal view returns (bool) {
        if (publicKey.length != PK_LEN) revert BadKeyLength();
        if (sig.length != SIG_LEN) return false;
        (bool ok, bytes memory ret) = verifier.staticcall(abi.encodePacked(publicKey, sig, digest));
        return ok && ret.length == 32 && abi.decode(ret, (uint256)) == 1;
    }
}
