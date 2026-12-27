const { ipcRenderer } = require("electron");
const { logStage, logStalls } = require('../src/client/interfaces/utils');
logStage('window', 'loading the viewer code');
const interfaces = require('../src/client/interfaces/interfaces').interfaces;
// Timers in a hidden window run less often; that isn't the window hanging.
logStalls('window', () => document.hidden);

// // Expose protected methods that allow the renderer process to use
// // the ipcRenderer without exposing the entire object
// contextBridge.exposeInMainWorld(
//     "api", {
//         send: (channel, data, callback) => {
//             // whitelist channels
//             let validChannels = ["toMain"];
//             if (validChannels.includes(channel)) {
//                 ipcRenderer.send(channel, data);
//                 if (callback) {
//                     callback();
//                 }
//             }
//         },
//         receive: (channel, func) => {
//             let validChannels = ["fromMain"];
//             if (validChannels.includes(channel)) {
//                 // Deliberately strip event as it includes `sender`
//                 ipcRenderer.on(channel, (event, ...args) => func(...args));
//             }
//         },
//         invoke: (channel, data, callback) => {
//             // whitelist channels
//             let validChannels = ["fromRenderer"];
//             if (validChannels.includes(channel)) {
//                 ipcRenderer.invoke(channel, data).then(response => {
//                     if (callback){
//                         callback(response)
//                     }
//                     console.log(response)
//                 });
//             }
//         },
//         rpcMessage: (channel, data, callback) => {
//             // whitelist channels
//             let validChannels = ["rpcMessage"];
//             if (validChannels.includes(channel)) {
//                 ipcRenderer.invoke(channel, data).then(response => {
//                     if (callback){
//                         callback(response)
//                     }
//                     console.log(response)
//                 });
//             }
//         },
//     }
// );

window.api = {};

window.api.send = (channel, data, callback) => {
    // whitelist channels
    let validChannels = ["toMain", "toRPC"];
    if (validChannels.includes(channel)) {
        ipcRenderer.send(channel, data);
        if (callback) {
            callback();
        }
    }
}

window.api.receive = (channel, func) => {
    let validChannels = ["fromMain", "fromRPC"];
    if (validChannels.includes(channel)) {
        // Deliberately strip event as it includes `sender`
        ipcRenderer.on(channel, (event, ...args) => func(...args));
    }
}

// Startup steps from the window's side, in the same log as the main process's.
window.api.logStage = (message) => logStage('window', message);

window.interfaces = interfaces;
logStage('window', 'viewer code loaded');
