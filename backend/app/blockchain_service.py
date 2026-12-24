
import os
from web3 import Web3
from dotenv import load_dotenv

load_dotenv()

# Blockchain configuration
RPC_URL = os.getenv("BLOCKCHAIN_RPC_URL")
CONTRACT_ADDRESS = os.getenv("CONTRACT_ADDRESS")
PRIVATE_KEY = os.getenv("BLOCKCHAIN_PRIVATE_KEY")
BLOCKCHAIN_ENABLED = os.getenv("BLOCKCHAIN_ENABLED", "True").lower() == "true"

# Minimal ABI for ComplaintRegistry
CONTRACT_ABI = [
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
]


class BlockchainService:

    def __init__(self):
        if not BLOCKCHAIN_ENABLED:
            raise RuntimeError("Blockchain integration is disabled")

        if not all([RPC_URL, CONTRACT_ADDRESS, PRIVATE_KEY]):
            raise RuntimeError("Missing blockchain environment variables")

        self.w3 = Web3(Web3.HTTPProvider(RPC_URL))

        if not self.w3.is_connected():
            raise ConnectionError("Cannot connect to Hardhat blockchain")

        self.account = self.w3.eth.account.from_key(PRIVATE_KEY)

        self.contract_address = Web3.to_checksum_address(CONTRACT_ADDRESS)

        self.contract = self.w3.eth.contract(
            address=self.contract_address,
            abi=CONTRACT_ABI
        )

    def register_complaint(self, complaint_id, complaint_hash):

        # Accept a SHA-256 hexadecimal digest
        if isinstance(complaint_hash, str):
            complaint_hash = complaint_hash.removeprefix("0x")
            complaint_hash = bytes.fromhex(complaint_hash)

        if len(complaint_hash) != 32:
            raise ValueError("Complaint hash must be exactly 32 bytes")

        nonce = self.w3.eth.get_transaction_count(
            self.account.address, "pending"
        )

        transaction = self.contract.functions.registerComplaint(
            complaint_id,
            complaint_hash
        ).build_transaction({
            "from": self.account.address,
            "nonce": nonce,
            "chainId": self.w3.eth.chain_id,
            "gas": 300000,
            "gasPrice": self.w3.eth.gas_price
        })

        signed_tx = self.account.sign_transaction(transaction)

        raw_tx = getattr(
            signed_tx,
            "raw_transaction",
            getattr(signed_tx, "rawTransaction", None)
        )

        tx_hash = self.w3.eth.send_raw_transaction(raw_tx)

        receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash)

        if receipt.status != 1:
            raise RuntimeError("Complaint registration transaction failed")

        return {
            "transaction_hash": tx_hash.hex(),
            "block_number": receipt.blockNumber,
            "wallet_address": self.account.address
        }

    def verify_complaint(self, complaint_id, complaint_hash):

        if isinstance(complaint_hash, str):
            complaint_hash = complaint_hash.removeprefix("0x")
            complaint_hash = bytes.fromhex(complaint_hash)

        if len(complaint_hash) != 32:
            raise ValueError("Complaint hash must be exactly 32 bytes")

        return self.contract.functions.verifyComplaint(
            complaint_id,
            complaint_hash
        ).call()


blockchain_service = None

if BLOCKCHAIN_ENABLED:
    try:
        blockchain_service = BlockchainService()
        print("Connected to CivicLens Hardhat blockchain!")
        print("Blockchain wallet:", blockchain_service.account.address)

    except Exception as error:
        print("Blockchain connection failed:", str(error))
