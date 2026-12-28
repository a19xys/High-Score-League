const fsp = require("fs/promises");
const path = require("path");
function parseFailureNote(raw) {
  const result = {
    failedAt: null,
    reason: null,
  };

  for (const line of String(raw || "").split(/\r?\n/)) {
    const separator = line.indexOf("=");

    if (separator === -1) {
      continue;
    }

    const key = line.slice(0, separator);
    const value = line.slice(separator + 1);

    if (key === "failedAt") {
      result.failedAt = value || null;
    }

    if (key === "reason") {
      result.reason = value || null;
    }
  }

  return result;
}

async function readFailureNote(config, jsonFilename) {
  const safeName = path.basename(jsonFilename);
  const notePath = path.join(config.eventsFailedDirAbs, `${safeName}.failed.txt`);

  try {
    const raw = await fsp.readFile(notePath, "utf8");

    return {
      exists: true,
      notePath,
      ...parseFailureNote(raw),
    };
  } catch (error) {
    if (error && error.code === "ENOENT") {
      return {
        exists: false,
        failedAt: null,
        notePath,
        reason: null,
      };
    }

    throw error;
  }
}

async function readRejectionNote(config, jsonFilename) {
  const safeName = path.basename(jsonFilename);
  const notePath = path.join(config.eventsRejectedDirAbs, `${safeName}.rejected.txt`);

  try {
    const raw = await fsp.readFile(notePath, "utf8");
    const values = {};
    for (const line of raw.split(/\r?\n/)) {
      const separator = line.indexOf("=");
      if (separator > 0) values[line.slice(0, separator)] = line.slice(separator + 1);
    }
    return { exists: true, notePath, ...values };
  } catch (error) {
    if (error && error.code === "ENOENT") return { exists: false, notePath };
    throw error;
  }
}

module.exports={parseFailureNote,readFailureNote,readRejectionNote};
