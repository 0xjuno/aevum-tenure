// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title MigrationAuthority
/// @notice Moves an existing ECDSA admin key to a hybrid (ECDSA + ML-DSA-65) policy without moving funds.
/// Follows the migration order in QDay's PQC roadmap (register an ML-DSA credential, enable a hybrid policy,
/// rotate or revoke later) and uses its planned function names. Adds one thing the roadmap does not have:
/// a credential must be committed first and can only be registered after a time lock, and the earliest
/// live commit wins. Someone who later derives the ECDSA key (Q-Day) cannot register their own credential
/// ahead of the owner, because the owner's commit is older.
///
/// ML-DSA-65 signatures are checked by an external verifier contract (eth-act/ml-dsa-fv v3, unmodified,
/// Apache-2.0): calldata = publicKey (1952) || signature (3309) || message, empty context string,
/// returns one word, 1 if valid.
contract MigrationAuthority {
    uint256 public constant PK_LEN = 1952;
    uint256 public constant SIG_LEN = 3309;
    bytes32 public constant DOMAIN_TAG = keccak256("Tenure.MigrationAuthority.v1");
    uint256 public constant MAX_OPEN_COMMITS = 16;

    enum Policy {
        ECDSA_ONLY,
        HYBRID
    }

    /// LEGACY_OPEN: no live commit, no credential. ECDSA alone acts at once (the risky state).
    /// LEGACY_GUARDED: a live commit or a registered credential while the policy is still ECDSA_ONLY.
    ///   ECDSA alone still acts, but changes to where money goes must wait out the time lock.
    /// HYBRID: credential registered and hybrid policy on. Money-route changes need ECDSA and ML-DSA together.
    /// FROZEN: hybrid policy on but the credential was revoked. Money-route changes are refused until a new
    ///   credential goes through commit, time lock and registration again.
    enum Mode {
        LEGACY_OPEN,
        LEGACY_GUARDED,
        HYBRID,
        FROZEN
    }

    struct Commit {
        bytes32 commitment; // keccak256(abi.encode(account, keccak256(publicKey), salt))
        uint64 at;
    }

    struct Account {
        bytes32 credential; // keccak256 of the registered ML-DSA-65 public key, zero if none
        Policy policy;
        uint64 epoch; // bumps on register, policy change, rotate, revoke; voids queued ECDSA-only actions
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
    event CredentialRegistered(address indexed account, uint256 indexed index, bytes32 pkHash, uint64 epoch);
    event CommitVoided(address indexed account, uint256 indexed index, bytes32 commitment);
    event PolicySet(address indexed account, Policy policy, uint64 epoch);
    event CredentialRotated(address indexed account, bytes32 oldPkHash, bytes32 newPkHash, uint64 epoch);
    event CredentialRevoked(address indexed account, bytes32 pkHash, uint64 epoch);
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
    error PolicyDowngrade();
    error PolicyUnchanged();
    error EmptyCommitment();
    error TooManyCommits();

    constructor(address verifier_, uint64 timelock_, uint64 revealWindow_) {
        require(verifier_.code.length > 0, "verifier has no code");
        require(timelock_ > 0 && revealWindow_ > 0, "zero window");
        verifier = verifier_;
        timelock = timelock_;
        revealWindow = revealWindow_;
    }

    // Commit and register. msg.sender is the legacy ECDSA account.

    /// @notice Commit to a future ML-DSA-65 credential. Only while no credential is registered.
    function commitPQCCredential(bytes32 commitment) external returns (uint256 index) {
        if (commitment == bytes32(0)) revert EmptyCommitment();
        Account storage a = accounts[msg.sender];
        if (a.credential != bytes32(0)) revert CredentialExists();
        Commit[] storage cs = commitsOf[msg.sender];
        // Drop expired commits at the front so every loop over open commits stays under MAX_OPEN_COMMITS.
        uint256 v = a.voidBelow;
        while (v < cs.length && block.timestamp > cs[v].at + timelock + revealWindow) v++;
        a.voidBelow = uint64(v);
        if (cs.length - v >= MAX_OPEN_COMMITS) revert TooManyCommits();
        index = cs.length;
        commitsOf[msg.sender].push(Commit(commitment, uint64(block.timestamp)));
        emit CredentialCommitted(msg.sender, index, commitment, uint64(block.timestamp) + timelock, uint64(block.timestamp) + timelock + revealWindow);
    }

    /// @notice Reveal a commit and register its credential. Needs: the commit's time lock is over, it has not
    /// expired, no earlier commit of this account is still live, and a proof of possession (an ML-DSA-65
    /// signature by the new key over the registration digest).
    function registerPQCCredential(uint256 index, bytes calldata publicKey, bytes32 salt, bytes calldata popSig) external {
        Account storage a = accounts[msg.sender];
        if (a.credential != bytes32(0)) revert CredentialExists();
        Commit[] storage cs = commitsOf[msg.sender];
        if (index >= cs.length) revert BadCommitIndex();
        if (index < a.voidBelow) revert CommitVoid();
        if (publicKey.length != PK_LEN) revert BadKeyLength();
        bytes32 pkHash = keccak256(publicKey);
        Commit memory c = cs[index];
        if (c.commitment != commitmentFor(msg.sender, pkHash, salt)) revert CommitMismatch();
        uint64 revealAfter = c.at + timelock;
        if (block.timestamp < revealAfter) revert TimelockActive(revealAfter);
        if (block.timestamp > revealAfter + revealWindow) revert CommitExpired(revealAfter + revealWindow);
        for (uint256 j = a.voidBelow; j < index; j++) {
            if (block.timestamp <= cs[j].at + timelock + revealWindow) revert EarlierCommitPending(j);
        }
        if (!_mldsa(publicKey, registrationDigest(msg.sender, pkHash), popSig)) revert BadSignature();

        uint256 from = a.voidBelow;
        a.voidBelow = uint64(cs.length);
        a.credential = pkHash;
        a.registeredAt = uint64(block.timestamp);
        a.epoch += 1;
        emit CredentialRegistered(msg.sender, index, pkHash, a.epoch);
        for (uint256 j = from; j < cs.length; j++) {
            if (j != index) emit CommitVoided(msg.sender, j, cs[j].commitment);
        }
    }

    /// @notice Turn on the hybrid policy. One way: there is no switch back to ECDSA_ONLY.
    function setAccountPolicy(Policy policy, bytes calldata publicKey, bytes calldata sig) external {
        Account storage a = accounts[msg.sender];
        if (a.credential == bytes32(0)) revert NoCredential();
        if (policy == a.policy) revert PolicyUnchanged();
        if (policy == Policy.ECDSA_ONLY) revert PolicyDowngrade();
        _checkHybrid(msg.sender, address(this), keccak256(abi.encode("setAccountPolicy", policy)), publicKey, sig);
        a.policy = policy;
        a.epoch += 1;
        emit PolicySet(msg.sender, policy, a.epoch);
    }

    /// @notice Replace the credential. The old and the new key both sign the same digest, and the tx comes
    /// from the ECDSA account, so rotation is always hybrid.
    function rotatePQCCredential(bytes calldata oldPk, bytes calldata oldSig, bytes calldata newPk, bytes calldata newSig) external {
        Account storage a = accounts[msg.sender];
        if (a.credential == bytes32(0)) revert NoCredential();
        if (newPk.length != PK_LEN) revert BadKeyLength();
        bytes32 newHash = keccak256(newPk);
        bytes32 actionHash = keccak256(abi.encode("rotatePQCCredential", newHash));
        bytes32 digest = hybridDigest(msg.sender, address(this), actionHash, a.nonce);
        if (!_mldsa(newPk, digest, newSig)) revert BadSignature();
        _checkHybrid(msg.sender, address(this), actionHash, oldPk, oldSig);
        bytes32 oldHash = a.credential;
        a.credential = newHash;
        a.epoch += 1;
        emit CredentialRotated(msg.sender, oldHash, newHash, a.epoch);
    }

    /// @notice Revoke the credential (hybrid-signed). If the hybrid policy was on, the account becomes FROZEN:
    /// money-route changes stop until a new credential goes through commit, time lock and registration.
    function revokePQCCredential(bytes calldata publicKey, bytes calldata sig) external {
        Account storage a = accounts[msg.sender];
        if (a.credential == bytes32(0)) revert NoCredential();
        _checkHybrid(msg.sender, address(this), keccak256("revokePQCCredential"), publicKey, sig);
        bytes32 old = a.credential;
        a.credential = bytes32(0);
        a.voidBelow = uint64(commitsOf[msg.sender].length);
        a.epoch += 1;
        emit CredentialRevoked(msg.sender, old, a.epoch);
    }

    /// @notice Called by a consumer contract (the payroll vault) after it has checked that the tx sender is
    /// `account`. The digest binds the consumer address, so a signature made for one vault cannot be used
    /// on another, and the nonce makes each signature single use.
    function verifyHybrid(address account, bytes32 actionHash, bytes calldata publicKey, bytes calldata sig) external {
        _checkHybrid(account, msg.sender, actionHash, publicKey, sig);
    }

    function modeOf(address account) public view returns (Mode) {
        Account storage a = accounts[account];
        if (a.policy == Policy.HYBRID) return a.credential == bytes32(0) ? Mode.FROZEN : Mode.HYBRID;
        if (a.credential != bytes32(0)) return Mode.LEGACY_GUARDED;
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

    /// @notice How long an ECDSA-only money-route change waits while a commit is live or a credential is
    /// registered without the hybrid policy. Equal to a commit's whole life (time lock plus reveal window), so a
    /// change queued after the owner's commit can never mature before the owner's commit has had its full
    /// chance to register, and registration voids it.
    function guardDelay() public view returns (uint64) {
        return timelock + revealWindow;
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

    function registrationDigest(address account, bytes32 pkHash) public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TAG, block.chainid, address(this), "registerPQCCredential", account, pkHash));
    }

    function hybridDigest(address account, address consumer, bytes32 actionHash, uint256 nonce) public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TAG, block.chainid, address(this), consumer, account, actionHash, nonce));
    }

    function _checkHybrid(address account, address consumer, bytes32 actionHash, bytes calldata publicKey, bytes calldata sig) internal {
        Account storage a = accounts[account];
        if (a.credential == bytes32(0)) revert NoCredential();
        if (publicKey.length != PK_LEN) revert BadKeyLength();
        if (keccak256(publicKey) != a.credential) revert KeyMismatch();
        uint256 nonce = a.nonce;
        if (!_mldsa(publicKey, hybridDigest(account, consumer, actionHash, nonce), sig)) revert BadSignature();
        a.nonce = nonce + 1;
        emit HybridVerified(account, consumer, actionHash, nonce);
    }

    function _mldsa(bytes calldata publicKey, bytes32 digest, bytes calldata sig) internal view returns (bool) {
        if (publicKey.length != PK_LEN) revert BadKeyLength();
        if (sig.length != SIG_LEN) return false;
        (bool ok, bytes memory ret) = verifier.staticcall(abi.encodePacked(publicKey, sig, digest));
        return ok && ret.length == 32 && abi.decode(ret, (uint256)) == 1;
    }
}
