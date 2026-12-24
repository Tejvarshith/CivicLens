
const hre = require("hardhat");

async function main() {
    const contractAddress = "0x5FbDB2315678afecb367f032d93F642f64180aa3";

    const ComplaintRegistry = await hre.ethers.getContractFactory(
        "ComplaintRegistry"
    );

    const contract = ComplaintRegistry.attach(contractAddress);

    // Register a complaint
    const complaintId = "CIVIC001";

    const complaintHash = hre.ethers.keccak256(
        hre.ethers.toUtf8Bytes("Test civic complaint")
    );

    const tx = await contract.registerComplaint(
        complaintId,
        complaintHash
    );

    await tx.wait();

    console.log("Complaint registered successfully!");

    // Retrieve complaint
    const result = await contract.getComplaint(complaintId);

    console.log("Complaint Hash:", result[0]);
    console.log("Timestamp:", result[1].toString());
    console.log("Submitted By:", result[2]);
    console.log("Exists:", result[3]);

    // Verify complaint
    const isValid = await contract.verifyComplaint(
        complaintId,
        complaintHash
    );

    console.log("Complaint Verification:", isValid);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
