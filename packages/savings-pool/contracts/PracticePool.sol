// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IPracticeDollars {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/**
 * @title PracticePool
 * @notice PRACTICE ONLY. A savings pool that behaves like a real one, its bad days included: it lends the dollars to one borrower, who pays interest.
 *
 *         A share is worth more only once interest has really arrived, and less as soon as a loan is lost. What the borrower owes and hasn't paid
 *         counts for nothing. What is lent out can't be taken out, so on a day when nearly all of it is lent, not everybody can go.
 *
 *         Dollars that somebody just sends here change no price: it goes by its own books, and never by what lies at this address.
 */
contract PracticePool {
    string public constant name = "Practice savings";
    string public constant symbol = "pSAVE";
    uint8 public constant decimals = 12;
    string public constant version = "1";

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
    /// @dev Against whoever comes first and makes the first share so dear that the next one gets none.
    uint256 private constant MORE_SHARES = 1e6;
    uint256 private constant YEAR = 365 days;
    /// @dev Parts of a dollar unit that are owed. Paid as whole units, and the rest stays owed.
    uint256 private constant FINE = 1e18;

    address public immutable asset;
    /// @notice The only borrower, a program of ours. It alone borrows, pays, loses and sets what it pays.
    address public immutable borrower;

    /// @notice What can be taken out this second.
    uint256 public cash;
    /// @notice What the borrower has to give back.
    uint256 public lent;
    /// @notice What the borrower pays for a year on what it borrowed, in hundredths of a percent.
    uint256 public borrowRateBps;
    /// @notice All interest that has arrived, ever.
    uint256 public interestPaid;
    /// @notice All loans that were lost, ever.
    uint256 public loansLost;
    uint256 private _owedFine;
    uint256 private _owedSince;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => uint256) public nonces;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares);
    event InterestPaid(uint256 amount);
    event LoanLost(uint256 amount);
    event Borrowed(uint256 amount);
    event Repaid(uint256 amount);

    error NetworkRefused(uint256 chainId);
    error NotTheBorrower();
    error NothingForIt();
    error NotEnoughCash(uint256 asked, uint256 cash);
    error NotEnoughShares();
    error NotAllowed();
    error PermitRefused();

    modifier onlyBorrower() {
        if (msg.sender != borrower) revert NotTheBorrower();
        _count();
        _;
    }

    constructor(address asset_, address borrower_) {
        if (block.chainid != 84532 && block.chainid != 31337) revert NetworkRefused(block.chainid);
        asset = asset_;
        borrower = borrower_;
        _owedSince = block.timestamp;
    }

    // ---------------------------------------------------------------- savers, by ERC-4626

    function totalAssets() public view returns (uint256) {
        return cash + lent;
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return assets * (totalSupply + MORE_SHARES) / (totalAssets() + 1);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return shares * (totalAssets() + 1) / (totalSupply + MORE_SHARES);
    }

    function maxDeposit(address) external pure returns (uint256) {
        return type(uint128).max;
    }

    function maxMint(address) external pure returns (uint256) {
        return type(uint128).max;
    }

    function maxWithdraw(address owner) public view returns (uint256) {
        uint256 worth = convertToAssets(balanceOf[owner]);
        return worth < cash ? worth : cash;
    }

    function maxRedeem(address owner) external view returns (uint256) {
        uint256 most = balanceOf[owner];
        if (convertToAssets(most) <= cash) return most;
        return convertToShares(cash);
    }

    function previewDeposit(uint256 assets) external view returns (uint256) {
        return convertToShares(assets);
    }

    function previewMint(uint256 shares) public view returns (uint256) {
        return _up(shares * (totalAssets() + 1), totalSupply + MORE_SHARES);
    }

    function previewWithdraw(uint256 assets) public view returns (uint256) {
        return _up(assets * (totalSupply + MORE_SHARES), totalAssets() + 1);
    }

    function previewRedeem(uint256 shares) external view returns (uint256) {
        return convertToAssets(shares);
    }

    function deposit(uint256 assets, address receiver) external returns (uint256 shares) {
        shares = convertToShares(assets);
        _enter(receiver, assets, shares);
    }

    function mint(uint256 shares, address receiver) external returns (uint256 assets) {
        assets = previewMint(shares);
        _enter(receiver, assets, shares);
    }

    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares) {
        shares = previewWithdraw(assets);
        _leave(receiver, owner, assets, shares);
    }

    function redeem(uint256 shares, address receiver, address owner) external returns (uint256 assets) {
        assets = convertToAssets(shares);
        _leave(receiver, owner, assets, shares);
    }

    function _enter(address receiver, uint256 assets, uint256 shares) private {
        if (assets == 0 || shares == 0) revert NothingForIt();
        cash += assets;
        totalSupply += shares;
        balanceOf[receiver] += shares;
        IPracticeDollars(asset).transferFrom(msg.sender, address(this), assets);
        emit Transfer(address(0), receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
    }

    function _leave(address receiver, address owner, uint256 assets, uint256 shares) private {
        if (assets == 0 || shares == 0) revert NothingForIt();
        if (assets > cash) revert NotEnoughCash(assets, cash);
        if (msg.sender != owner) _spend(owner, shares);
        if (balanceOf[owner] < shares) revert NotEnoughShares();
        cash -= assets;
        totalSupply -= shares;
        balanceOf[owner] -= shares;
        IPracticeDollars(asset).transfer(receiver, assets);
        emit Transfer(owner, address(0), shares);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }

    // ---------------------------------------------------------------- shares, by ERC-20 and ERC-2612

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        _spend(from, amount);
        _move(from, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external {
        bytes32 said = keccak256(abi.encode(PERMIT_TYPEHASH, owner, spender, value, nonces[owner]++, deadline));
        address by = ecrecover(keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), said)), v, r, s);
        if (block.timestamp > deadline || by == address(0) || by != owner) revert PermitRefused();
        allowance[owner][spender] = value;
        emit Approval(owner, spender, value);
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256(bytes(name)), keccak256(bytes(version)), block.chainid, address(this)));
    }

    function _spend(address owner, uint256 amount) private {
        uint256 allowed = allowance[owner][msg.sender];
        if (allowed < amount) revert NotAllowed();
        if (allowed != type(uint256).max) allowance[owner][msg.sender] = allowed - amount;
    }

    function _move(address from, address to, uint256 amount) private {
        if (balanceOf[from] < amount) revert NotEnoughShares();
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }

    // ---------------------------------------------------------------- the borrower

    /// @notice What it owes in interest by now, in whole units. No share is worth more for it before it is paid.
    function interestOwed() public view returns (uint256) {
        return (_owedFine + _newlyOwed()) / FINE;
    }

    /// @notice What a year on savings here would bring if nothing changed: what the borrower pays, spread over all of it. In millionths.
    function rateNow() external view returns (uint256) {
        return totalAssets() == 0 ? 0 : borrowRateBps * 100 * lent / totalAssets();
    }

    function setBorrowRate(uint256 bps) external onlyBorrower {
        borrowRateBps = bps;
    }

    function borrow(uint256 amount) external onlyBorrower {
        if (amount > cash) revert NotEnoughCash(amount, cash);
        cash -= amount;
        lent += amount;
        IPracticeDollars(asset).transfer(borrower, amount);
        emit Borrowed(amount);
    }

    function repay(uint256 amount) external onlyBorrower {
        lent -= amount;
        cash += amount;
        IPracticeDollars(asset).transferFrom(borrower, address(this), amount);
        emit Repaid(amount);
    }

    function payInterest() external onlyBorrower returns (uint256 amount) {
        amount = _owedFine / FINE;
        if (amount == 0) return 0;
        _owedFine -= amount * FINE;
        interestPaid += amount;
        cash += amount;
        IPracticeDollars(asset).transferFrom(borrower, address(this), amount);
        emit InterestPaid(amount);
    }

    /// @notice Interest for time that hasn't passed, so that somebody who tries it can see a month in a minute. It is really paid, like any other.
    function payAhead(uint256 amount) external onlyBorrower {
        interestPaid += amount;
        cash += amount;
        IPracticeDollars(asset).transferFrom(borrower, address(this), amount);
        emit InterestPaid(amount);
    }

    /// @notice A loan that never comes back. Everybody in the pool carries it, by their share.
    function loseLoan(uint256 amount) external onlyBorrower {
        lent -= amount;
        loansLost += amount;
        emit LoanLost(amount);
    }

    function _newlyOwed() private view returns (uint256) {
        return lent * borrowRateBps * (block.timestamp - _owedSince) * FINE / (10_000 * YEAR);
    }

    /// @dev Before anything changes that the interest goes by.
    function _count() private {
        _owedFine += _newlyOwed();
        _owedSince = block.timestamp;
    }

    function _up(uint256 a, uint256 b) private pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }
}
