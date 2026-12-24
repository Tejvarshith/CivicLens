
const hre = require("hardhat");

async function main() {
    const ComplaintRegistry = await hre.ethers.getContractFactory(
        "ComplaintRegistry"
    );

    const complaintRegistry = await ComplaintRegistry.deploy();

    await complaintRegistry.waitForDeployment();

    const address = await complaintRegistry.getAddress();

    console.log("ComplaintRegistry deployed successfully!");
    console.log("Contract Address:", address);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
