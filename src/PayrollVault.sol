// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MigrationAuthority} from "./MigrationAuthority.sol";

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @title PayrollVault
/// @notice One employer's payroll and vesting vault in tUSD8. A payroll agent pays due periods with a scoped
/// session key (cap per period, expiry). The employer's admin authority lives in MigrationAuthority, so the
/// admin key can move from ECDSA to a hybrid ECDSA + ML-DSA-65 policy while payments keep going and the vault
/// balance never moves.
///
/// Every admin action goes through act() (ECDSA alone) or actHybrid() (ECDSA and ML-DSA-65, relayable) and is
/// graded by the admin's mode:
///                    money-route actions                operating actions
///                    (add schedule, change payee,       (issue or revoke a session, pause, unpause,
///                    amount or length, claw back,       cancel a queued change)
///                    set treasury)
///   LEGACY_OPEN      ECDSA alone, at once               ECDSA alone, at once
///   LEGACY_GUARDED   ECDSA alone is queued for          ECDSA alone, at once (pay keeps running while
///                    guardDelay and dies when a         a commit waits)
///                    credential is registered
///   HYBRID           ECDSA + ML-DSA-65                  ECDSA + ML-DSA-65
///   FROZEN           refused                            refused
/// pay() needs only the agent's session key, in every mode.
contract PayrollVault {
    enum Kind {
        ADD_SCHEDULE, // a: payee, b: amountPerPeriod, c: start, d: periods
        CHANGE_PAYEE, // id, a: new payee
        CHANGE_SCHEDULE, // id, b: amountPerPeriod, d: periods (end a schedule by setting periods = paid)
        CLAWBACK, // b: amount, sent to treasury
        SET_TREASURY, // a: new treasury
        ISSUE_SESSION, // a: agent, b: cap per period, c: expiresAt
        REVOKE_SESSION, // a: agent
        PAUSE,
        UNPAUSE,
        CANCEL_QUEUED // id: queue id
    }

    struct Action {
        Kind kind;
        uint256 id;
        address a;
        uint256 b;
        uint64 c;
        uint32 d;
    }

    struct Schedule {
        address payee;
        uint128 amountPerPeriod;
        uint64 start;
        uint32 periods;
        uint32 paid;
    }

    struct Session {
        uint128 capPerPeriod;
        uint64 expiresAt;
    }

    struct Queued {
        bytes32 actionHash;
        uint64 eta;
        uint64 expires; // a queued change that is not run within one time lock after its eta is void
        uint64 epoch;
        uint8 state; // 1 queued, 2 executed, 3 voided or cancelled
    }

    IERC20 public immutable token;
    MigrationAuthority public immutable authority;
    address public immutable admin; // the employer's legacy ECDSA account
    uint64 public immutable period; // seconds per pay period (30 days in production)
    uint64 public immutable anchor; // period index 0 starts here

    address public treasury;
    bool public paused;
    Schedule[] internal schedules;
    mapping(address => Session) public sessions;
    mapping(address => mapping(uint256 => uint256)) public spentInPeriod; // agent => period index => paid
    Queued[] internal queue;

    event Paid(uint256 indexed scheduleId, uint256 indexed periodIndex, address indexed payee, uint256 amount, address agent);
    event ActionExecuted(uint256 indexed queueId, Kind kind, bytes32 actionHash, MigrationAuthority.Mode mode, bool hybrid);
    event ActionQueued(uint256 indexed queueId, Kind kind, bytes32 actionHash, uint64 eta, uint64 epoch);
    event QueuedVoided(uint256 indexed queueId, bytes32 actionHash);
    event QueuedCancelled(uint256 indexed queueId);
    event ScheduleAdded(uint256 indexed id, address payee, uint256 amountPerPeriod, uint64 start, uint32 periods);
    event PayeeChanged(uint256 indexed id, address oldPayee, address newPayee);
    event ScheduleChanged(uint256 indexed id, uint256 amountPerPeriod, uint32 periods);
    event ClawedBack(address indexed treasury, uint256 amount);
    event TreasurySet(address treasury);
    event SessionIssued(address indexed agent, uint256 capPerPeriod, uint64 expiresAt);
    event SessionRevoked(address indexed agent);
    event Paused(bool paused);

    error NotAdmin();
    error NotAgent();
    error SessionExpired();
    error OverCap(uint256 wouldSpend, uint256 cap);
    error IsPaused();
    error NothingDue(uint256 scheduleId);
    error IdsNotIncreasing();
    error Frozen();
    error HybridRequired();
    error NotQueued();
    error TooEarly(uint64 eta);
    error BadAction();
    error TransferFailed();

    constructor(IERC20 token_, MigrationAuthority authority_, address admin_, address treasury_, uint64 period_, uint64 anchor_) {
        require(address(token_) != address(0) && address(authority_) != address(0), "zero");
        require(admin_ != address(0) && treasury_ != address(0) && period_ > 0, "bad args");
        token = token_;
        authority = authority_;
        admin = admin_;
        treasury = treasury_;
        period = period_;
        anchor = anchor_;
    }

    /// @notice Pay the next due period of each listed schedule. Ids must be strictly increasing, so each schedule
    /// pays at most one period per call; a period is paid at most once (paid counter); the total per agent per
    /// period index stays under the session cap.
    function pay(uint256[] calldata ids) external returns (uint256 total) {
        if (paused) revert IsPaused();
        Session memory s = sessions[msg.sender];
        if (s.capPerPeriod == 0) revert NotAgent();
        if (block.timestamp >= s.expiresAt) revert SessionExpired();
        uint256 pIdx = currentPeriodIndex();
        for (uint256 i = 0; i < ids.length; i++) {
            if (i > 0 && ids[i] <= ids[i - 1]) revert IdsNotIncreasing();
            Schedule storage sc = schedules[ids[i]];
            uint32 k = sc.paid;
            if (k >= sc.periods || block.timestamp < uint256(sc.start) + uint256(k) * period) revert NothingDue(ids[i]);
            sc.paid = k + 1;
            total += sc.amountPerPeriod;
            emit Paid(ids[i], k, sc.payee, sc.amountPerPeriod, msg.sender);
            if (!token.transfer(sc.payee, sc.amountPerPeriod)) revert TransferFailed();
        }
        uint256 spent = spentInPeriod[msg.sender][pIdx] + total;
        if (spent > s.capPerPeriod) revert OverCap(spent, s.capPerPeriod);
        spentInPeriod[msg.sender][pIdx] = spent;
    }

    /// @notice Admin action with ECDSA alone: the tx must come from the admin. Graded by mode (see above).
    /// @return queueId the queue slot (executed at once or waiting)
    function act(Action calldata action) external returns (uint256 queueId) {
        if (msg.sender != admin) revert NotAdmin();
        bytes32 h = actionHash(action);
        MigrationAuthority.Mode mode = authority.modeOf(admin);
        if (mode == MigrationAuthority.Mode.FROZEN) revert Frozen();
        if (mode == MigrationAuthority.Mode.HYBRID) revert HybridRequired();
        queueId = queue.length;
        if (mode == MigrationAuthority.Mode.LEGACY_OPEN || !isRoute(action.kind)) {
            queue.push(Queued(h, uint64(block.timestamp), uint64(block.timestamp), authority.epochOf(admin), 2));
            _apply(action);
            emit ActionExecuted(queueId, action.kind, h, mode, false);
        } else {
            uint64 eta = uint64(block.timestamp) + authority.guardDelay();
            uint64 ep = authority.epochOf(admin);
            queue.push(Queued(h, eta, eta + authority.timelock(), ep, 1));
            emit ActionQueued(queueId, action.kind, h, eta, ep);
        }
    }

    /// @notice Admin action with both signatures. Anyone may submit it: the ECDSA half is the tx sender if the
    /// admin sends it, otherwise an ECDSA signature by the admin in `h.ecdsaSig`. The ML-DSA-65 half and the
    /// deadline are checked by the authority over a digest bound to this vault, this action and the nonce.
    function actHybrid(Action calldata action, MigrationAuthority.Hybrid calldata hyb) external {
        bytes32 h = actionHash(action);
        MigrationAuthority.Mode mode = authority.modeOf(admin);
        if (mode == MigrationAuthority.Mode.FROZEN) revert Frozen();
        authority.verifyHybrid(admin, h, hyb, msg.sender == admin);
        _apply(action);
        emit ActionExecuted(type(uint256).max, action.kind, h, mode, true);
    }

    /// @notice Run a queued ECDSA-only action after its wait, if the admin is still in a legacy mode and its epoch
    /// has not moved since; otherwise the entry is voided. Anyone may call; only the stored hash can run.
    function executeQueued(uint256 queueId, Action calldata action) external {
        Queued storage q = queue[queueId];
        if (q.state != 1) revert NotQueued();
        if (q.actionHash != actionHash(action)) revert BadAction();
        if (block.timestamp < q.eta) revert TooEarly(q.eta);
        MigrationAuthority.Mode mode = authority.modeOf(admin);
        if (authority.epochOf(admin) != q.epoch || mode == MigrationAuthority.Mode.HYBRID || mode == MigrationAuthority.Mode.FROZEN || block.timestamp > q.expires) {
            q.state = 3;
            emit QueuedVoided(queueId, q.actionHash);
            return;
        }
        q.state = 2;
        _apply(action);
        emit ActionExecuted(queueId, action.kind, q.actionHash, mode, false);
    }

    function _apply(Action calldata x) internal {
        if (x.kind == Kind.ADD_SCHEDULE) {
            require(x.a != address(0) && x.b > 0 && x.b <= type(uint128).max && x.d > 0, "bad schedule");
            schedules.push(Schedule(x.a, uint128(x.b), x.c, x.d, 0));
            emit ScheduleAdded(schedules.length - 1, x.a, x.b, x.c, x.d);
        } else if (x.kind == Kind.CHANGE_PAYEE) {
            require(x.a != address(0), "zero payee");
            Schedule storage sc = schedules[x.id];
            emit PayeeChanged(x.id, sc.payee, x.a);
            sc.payee = x.a;
        } else if (x.kind == Kind.CHANGE_SCHEDULE) {
            Schedule storage sc = schedules[x.id];
            require(x.b > 0 && x.b <= type(uint128).max && x.d >= sc.paid, "bad change");
            sc.amountPerPeriod = uint128(x.b);
            sc.periods = x.d;
            emit ScheduleChanged(x.id, x.b, x.d);
        } else if (x.kind == Kind.CLAWBACK) {
            emit ClawedBack(treasury, x.b);
            if (!token.transfer(treasury, x.b)) revert TransferFailed();
        } else if (x.kind == Kind.SET_TREASURY) {
            require(x.a != address(0), "zero treasury");
            treasury = x.a;
            emit TreasurySet(x.a);
        } else if (x.kind == Kind.ISSUE_SESSION) {
            require(x.a != address(0) && x.b > 0 && x.b <= type(uint128).max, "bad session");
            sessions[x.a] = Session(uint128(x.b), x.c);
            emit SessionIssued(x.a, x.b, x.c);
        } else if (x.kind == Kind.REVOKE_SESSION) {
            delete sessions[x.a];
            emit SessionRevoked(x.a);
        } else if (x.kind == Kind.PAUSE) {
            paused = true;
            emit Paused(true);
        } else if (x.kind == Kind.UNPAUSE) {
            paused = false;
            emit Paused(false);
        } else if (x.kind == Kind.CANCEL_QUEUED) {
            Queued storage q = queue[x.id];
            if (q.state != 1) revert NotQueued();
            q.state = 3;
            emit QueuedCancelled(x.id);
        } else {
            revert BadAction();
        }
    }

    /// @notice Money-route actions change where or how much money goes.
    function isRoute(Kind kind) public pure returns (bool) {
        return kind <= Kind.SET_TREASURY;
    }

    function actionHash(Action calldata action) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), action));
    }

    function currentPeriodIndex() public view returns (uint256) {
        return block.timestamp < anchor ? 0 : (block.timestamp - anchor) / period;
    }

    function scheduleCount() external view returns (uint256) {
        return schedules.length;
    }

    function scheduleAt(uint256 id) external view returns (Schedule memory) {
        return schedules[id];
    }

    function queueLength() external view returns (uint256) {
        return queue.length;
    }

    function queuedAt(uint256 id) external view returns (Queued memory) {
        return queue[id];
    }

    /// @notice Queued ECDSA-only route changes that could still run (shown in the migration list).
    function pendingQueued() external view returns (uint256 n) {
        MigrationAuthority.Mode mode = authority.modeOf(admin);
        if (mode == MigrationAuthority.Mode.HYBRID || mode == MigrationAuthority.Mode.FROZEN) return 0;
        uint64 ep = authority.epochOf(admin);
        for (uint256 i = 0; i < queue.length; i++) {
            Queued memory q = queue[i];
            if (q.state == 1 && q.epoch == ep && block.timestamp <= q.expires) n++;
        }
    }

    /// @notice Amount still owed under all schedules (unpaid periods times amount).
    function obligations() public view returns (uint256 total) {
        for (uint256 i = 0; i < schedules.length; i++) {
            Schedule memory sc = schedules[i];
            total += uint256(sc.periods - sc.paid) * sc.amountPerPeriod;
        }
    }

    function balance() external view returns (uint256) {
        return token.balanceOf(address(this));
    }
}
