// Isolated test preload; never used by the release server.
const http = require("node:http");
const nativeListen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args) {
    if ((typeof args[0] === "string" && /^\d+$/.test(args[0])) || typeof args[0] === "number") {
        if (typeof args[1] !== "string") args.splice(1, 0, "127.0.0.1");
    }
    return nativeListen.apply(this, args);
};
