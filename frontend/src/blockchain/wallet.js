
import { ethers } from "ethers";

export async function connectWallet() {
    if (!window.ethereum) {
        alert("Please install MetaMask!");
        return null;
    }

    try {
        const accounts = await window.ethereum.request({
            method: "eth_requestAccounts"
        });

        const provider = new ethers.BrowserProvider(window.ethereum);

        const signer = await provider.getSigner();

        return {
            account: accounts[0],
            provider,
            signer
        };

    } catch (error) {
        console.error("Wallet connection failed:", error);
        alert("Wallet connection failed!");
        return null;
    }
}
