import { startServer } from "@codexsun/framework";

// One port for API + web. Add this app's routes in register(app, db).
await startServer({ name: "tconnect", root: new URL("../../", import.meta.url) });
