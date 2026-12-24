
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract ComplaintRegistry {
    struct ComplaintRecord {
        bytes32 complaintHash;
        uint256 timestamp;
        address submittedBy;
        bool exists;
    }

    mapping(string => ComplaintRecord) private complaints;

    event ComplaintRegistered(
        string complaintId,
        bytes32 complaintHash,
        uint256 timestamp,
        address submittedBy
    );

    function registerComplaint(
        string memory complaintId,
        bytes32 complaintHash
    ) public {
        require(bytes(complaintId).length > 0, "Complaint ID required");
        require(complaintHash != bytes32(0), "Invalid complaint hash");
        require(!complaints[complaintId].exists, "Complaint already registered");

        complaints[complaintId] = ComplaintRecord({
            complaintHash: complaintHash,
            timestamp: block.timestamp,
            submittedBy: msg.sender,
            exists: true
        });

        emit ComplaintRegistered(
            complaintId,
            complaintHash,
            block.timestamp,
            msg.sender
        );
    }

    function verifyComplaint(
        string memory complaintId,
        bytes32 submittedHash
    ) public view returns (bool) {
        ComplaintRecord memory record = complaints[complaintId];

        return record.exists && record.complaintHash == submittedHash;
    }

    function getComplaint(
        string memory complaintId
    ) public view returns (
        bytes32 complaintHash,
        uint256 timestamp,
        address submittedBy,
        bool exists
    ) {
        ComplaintRecord memory record = complaints[complaintId];

        return (
            record.complaintHash,
            record.timestamp,
            record.submittedBy,
            record.exists
        );
    }
}
