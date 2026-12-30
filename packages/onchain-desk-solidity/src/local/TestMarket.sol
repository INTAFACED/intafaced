// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IToken {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// LOCAL CHAIN ONLY. A market with one price, which stands in for the pools a solver would trade with.
contract TestMarket {
    /// How much of `buy` one whole unit of `sell` brings: `buy = sell * up / down`.
    struct Price {
        uint256 up;
        uint256 down;
    }

    mapping(address sell => mapping(address buy => Price)) public prices;

    function setPrice(address sell, address buy, uint256 up, uint256 down) external {
        prices[sell][buy] = Price(up, down);
    }

    function quote(address sell, address buy, uint256 amount) public view returns (uint256) {
        Price memory p = prices[sell][buy];
        require(p.down > 0, "no market");
        return amount * p.up / p.down;
    }

    function swap(address sell, address buy, uint256 amount) external returns (uint256 out) {
        out = quote(sell, buy, amount);
        require(IToken(sell).transferFrom(msg.sender, address(this), amount), "in");
        require(IToken(buy).transfer(msg.sender, out), "out");
    }
}
