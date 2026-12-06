// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev secp256k1 recovery with the malleability and v-value checks that
/// matter when a signature is the only thing standing between a job and its money.
library ECDSA {
    // secp256k1n / 2, the upper bound for a canonical s value.
    uint256 internal constant _HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    function recover(bytes32 digest, bytes memory signature)
        internal
        pure
        returns (address signer)
    {
        require(signature.length == 65, "BAD_SIG_LEN");

        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(signature, 0x20))
            s := mload(add(signature, 0x40))
            v := byte(0, mload(add(signature, 0x60)))
        }

        if (v < 27) v += 27;
        require(v == 27 || v == 28, "BAD_SIG_V");
        require(uint256(s) <= _HALF_N, "BAD_SIG_S");

        signer = ecrecover(digest, v, r, s);
        require(signer != address(0), "BAD_SIG");
    }
}
