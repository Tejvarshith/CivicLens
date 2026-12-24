
from app.blockchain_service import blockchain_service
from web3 import Web3

def main():
    if blockchain_service is None:
        print("Blockchain service is unavailable")
        return

    complaint_id = "CIVIC_PYTHON_001"

    # Generate a 32-byte test hash
    complaint_hash = Web3.keccak(
        text="CivicLens Python blockchain integration test"
    )

    # Register complaint
    result = blockchain_service.register_complaint(
        complaint_id,
        complaint_hash
    )

    print("\nComplaint registered successfully!")
    print("Transaction Hash:", result["transaction_hash"])
    print("Block Number:", result["block_number"])
    print("Wallet:", result["wallet_address"])

    # Verify complaint
    is_valid = blockchain_service.verify_complaint(
        complaint_id,
        complaint_hash
    )

    print("Verification Result:", is_valid)


if __name__ == "__main__":
    main()
