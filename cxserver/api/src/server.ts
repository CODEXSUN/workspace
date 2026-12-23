import { startServer } from "@codexsun/framework";

await startServer({ name: "cxserver", root: new URL("../../", import.meta.url) });
