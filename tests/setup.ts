// A fixed test key, so tests never depend on the real one.
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
