import { readFileSync, writeFileSync } from "node:fs";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const write = (file, value) =>
  writeFileSync(file, JSON.stringify(value, null, "\t") + "\n");

// npm has already written the new version to package.json.
const { version } = read("package.json");

const manifest = read("manifest.json");
manifest.version = version;
write("manifest.json", manifest);

// versions.json maps each plugin version to the oldest supported Obsidian.
const versions = read("versions.json");
if (!Object.hasOwn(versions, version)) {
  versions[version] = manifest.minAppVersion;
  write("versions.json", versions);
}
