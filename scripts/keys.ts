// node scripts/keys.ts init testnet   creates the key file outside the repo if missing, prints addresses only
// node scripts/keys.ts show testnet   prints addresses and public-key hashes only
import { initRoles, loadRoles, publicView, rolesFile } from "./lib/keys.ts";

const [cmd, network = "testnet"] = process.argv.slice(2);
if (cmd === "init") {
  const made = initRoles(network);
  console.log(made ? `created ${rolesFile(network)}` : `kept existing ${rolesFile(network)}`);
}
if (cmd === "init" || cmd === "show") {
  console.log(JSON.stringify(publicView(loadRoles(network)), null, 2));
} else {
  console.log("usage: node scripts/keys.ts init|show [testnet|fork]");
}
