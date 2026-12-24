
import { ethers } from "ethers";

// Your deployed smart contract address
export const CONTRACT_ADDRESS =
  "0x5FbDB2315678afecb367f032d93F642f64180aa3";

// ABI of ComplaintRegistry
export const CONTRACT_ABI = [
  {
    "inputs": [
      {"internalType": "string", "name": "complaintId", "type": "string"},
      {"internalType": "bytes32", "name": "complaintHash", "type": "bytes32"}
    ],
    "name": "registerComplaint",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      {"internalType": "string", "name": "complaintId", "type": "string"}
    ],
    "name": "getComplaint",
    "outputs": [
      {"internalType": "bytes32", "name": "complaintHash", "type": "bytes32"},
      {"internalType": "uint256", "name": "timestamp", "type": "uint256"},
      {"internalType": "address", "name": "submittedBy", "type": "address"},
      {"internalType": "bool", "name": "exists", "type": "bool"}
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {"internalType": "string", "name": "complaintId", "type": "string"},
      {"internalType": "bytes32", "name": "submittedHash", "type": "bytes32"}
    ],
    "name": "verifyComplaint",
    "outputs": [
      {"internalType": "bool", "name": "", "type": "bool"}
    ],
    "stateMutability": "view",
    "type": "function"
  }
];
