// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MockSelfRegistry
/// @notice A local stand-in for Self's `SelfAgentRegistry`, for one purpose only:
/// proving that this market's verification path really reads a registry, applies a
/// sybil limit, and refuses an agent without a human proof.
///
/// It is a test fixture. It is never deployed to Celo and the app never points at it
/// unless `SELF_REGISTRY_ADDRESS` says so.
contract MockSelfRegistry {
    struct AgentCredentials {
        string issuingState;
        string[] name;
        string idNumber;
        string nationality;
        string dateOfBirth;
        string gender;
        string expiryDate;
        uint256 olderThan;
        bool[3] ofac;
    }

    address public selfProofProvider;

    mapping(bytes32 => uint256) private _agentIdOf;
    mapping(uint256 => address) private _ownerOf;
    mapping(uint256 => uint256) private _nullifierOf;
    mapping(uint256 => address) private _providerOf;
    mapping(uint256 => uint256) private _expiresOf;
    mapping(uint256 => AgentCredentials) private _credentials;
    mapping(uint256 => uint256) private _countForHuman;

    uint256 public nextId = 1;

    constructor(address provider) {
        selfProofProvider = provider == address(0) ? address(this) : provider;
    }

    /// @notice Bind an address to a human nullifier with a proof that expires.
    function register(address agent, uint256 nullifier, uint256 expiresAt) external returns (uint256 id) {
        bytes32 key = bytes32(uint256(uint160(agent)));
        id = _agentIdOf[key];
        if (id == 0) {
            id = nextId++;
            _agentIdOf[key] = id;
            _ownerOf[id] = agent;
            _nullifierOf[id] = nullifier;
            _providerOf[id] = selfProofProvider;
            _countForHuman[nullifier] += 1;
            _credentials[id].olderThan = 18;
        }
        _expiresOf[id] = expiresAt;
    }

    function deregister(address agent) external {
        bytes32 key = bytes32(uint256(uint160(agent)));
        uint256 id = _agentIdOf[key];
        if (id == 0) return;
        uint256 n = _nullifierOf[id];
        if (_countForHuman[n] > 0) _countForHuman[n] -= 1;
        delete _agentIdOf[key];
        delete _ownerOf[id];
        delete _expiresOf[id];
    }

    // ---------------------------------------------------- the reader surface

    function isVerifiedAgent(bytes32 agentKey) public view returns (bool) {
        uint256 id = _agentIdOf[agentKey];
        return id != 0 && _expiresOf[id] > block.timestamp;
    }

    function getAgentId(bytes32 agentKey) external view returns (uint256) {
        return _agentIdOf[agentKey];
    }

    function hasHumanProof(uint256 agentId) public view returns (bool) {
        return _ownerOf[agentId] != address(0);
    }

    function isProofFresh(uint256 agentId) public view returns (bool) {
        return _expiresOf[agentId] > block.timestamp;
    }

    function proofExpiresAt(uint256 agentId) external view returns (uint256) {
        return _expiresOf[agentId];
    }

    function getHumanNullifier(uint256 agentId) external view returns (uint256) {
        return _nullifierOf[agentId];
    }

    function getAgentCountForHuman(uint256 nullifier) external view returns (uint256) {
        return _countForHuman[nullifier];
    }

    function sameHuman(uint256 a, uint256 b) external view returns (bool) {
        return _ownerOf[a] != address(0) && _nullifierOf[a] == _nullifierOf[b];
    }

    function getProofProvider(uint256 agentId) external view returns (address) {
        return _providerOf[agentId];
    }

    function ownerOf(uint256 agentId) external view returns (address) {
        return _ownerOf[agentId];
    }

    function getAgentCredentials(uint256 agentId) external view returns (AgentCredentials memory) {
        return _credentials[agentId];
    }
}