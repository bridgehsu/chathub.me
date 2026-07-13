const Module = require("module");

const originalLoad = Module._load;

function electronDownloadCacheMode() {
  return {
    0: "ReadOnly",
    1: "WriteOnly",
    2: "ReadWrite",
    ReadOnly: 0,
    WriteOnly: 1,
    ReadWrite: 2
  };
}

Module._load = function patchedLoad(request, parent, isMain) {
  const loaded = originalLoad.apply(this, arguments);

  if (request === "@electron/get" || request.endsWith("/@electron/get")) {
    if (!loaded.ElectronDownloadCacheMode) {
      loaded.ElectronDownloadCacheMode = electronDownloadCacheMode();
    }
  }

  return loaded;
};
