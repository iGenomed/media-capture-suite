/*
 * MediaSink v2.0.1
 * Destination for merged bytes. Bytes are never held in memory as a whole:
 *  - 'file'   Chromium File System Access API: the user picks a real .mp4 and
 *             bytes stream straight to disk.
 *  - 'opfs'   Origin Private File System (Chromium + Firefox): bytes stream to
 *             a temporary file in browser-managed storage, then the finished
 *             file is handed to the download manager. Used when no picker is
 *             available (Firefox, or a browser with the picker disabled).
 *  - 'memory' Last resort only (no OPFS): chunks accumulate in memory and one
 *             Blob download is triggered at the end. Memory-bound; the UI
 *             warns about it explicitly.
 */
(function (root) {
  'use strict';

  function fileSink(name) {
    return root
      .showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }]
      })
      .then(function (handle) {
        return handle.createWritable().then(function (w) {
          var done = false;
          return {
            kind: 'file',
            name: handle.name,
            write: function (bytes) {
              return w.write(bytes);
            },
            close: function () {
              if (done) return Promise.resolve();
              done = true;
              return w.close();
            },
            abort: function () {
              if (done) return Promise.resolve();
              done = true;
              return w.abort().catch(function () {});
            }
          };
        });
      });
  }

  function opfsSupported() {
    return !!(
      root.navigator &&
      root.navigator.storage &&
      typeof root.navigator.storage.getDirectory === 'function' &&
      typeof root.FileSystemFileHandle === 'function' &&
      root.FileSystemFileHandle.prototype &&
      typeof root.FileSystemFileHandle.prototype.createWritable === 'function'
    );
  }

  function triggerDownload(blobOrFile, name) {
    var url = URL.createObjectURL(blobOrFile);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return url;
  }

  function opfsSink(name) {
    var dir = null;
    var tmpName = 'mc-save-' + Date.now() + '-' + Math.floor(Math.random() * 1e6) + '.mp4';
    return Promise.resolve()
      .then(function () { return root.navigator.storage.getDirectory(); })
      .then(function (d) {
        dir = d;
        return dir.getFileHandle(tmpName, { create: true });
      })
      .then(function (fh) {
        return fh.createWritable().then(function (w) {
          var done = false;
          function cleanup() {
            try {
              if (dir && typeof dir.removeEntry === 'function') {
                dir.removeEntry(tmpName).catch(function () {});
              }
            } catch (e) {}
          }
          return {
            kind: 'opfs',
            name: name,
            write: function (bytes) {
              return w.write(bytes);
            },
            close: function () {
              if (done) return Promise.resolve();
              done = true;
              return w.close().then(function () {
                return fh.getFile();
              }).then(function (file) {
                var url = triggerDownload(file, name);
                setTimeout(function () {
                  URL.revokeObjectURL(url);
                  cleanup();
                }, 120000);
              });
            },
            abort: function () {
              if (done) return Promise.resolve();
              done = true;
              return w.abort().catch(function () {}).then(cleanup);
            }
          };
        });
      });
  }

  function memorySink(name) {
    var chunks = [];
    var done = false;
    return Promise.resolve({
      kind: 'memory',
      name: name,
      write: function (bytes) {
        chunks.push(bytes);
        return Promise.resolve();
      },
      close: function () {
        if (done) return Promise.resolve();
        done = true;
        var blob = new Blob(chunks, { type: 'video/mp4' });
        chunks = [];
        var url = triggerDownload(blob, name);
        setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
        return Promise.resolve();
      },
      abort: function () {
        chunks = [];
        done = true;
        return Promise.resolve();
      }
    });
  }

  var api = {
    supportsFilePicker: function () {
      return typeof root.showSaveFilePicker === 'function';
    },
    /* 'file' | 'opfs' | 'memory' — what create() will use right now. */
    mode: function () {
      if (typeof root.showSaveFilePicker === 'function') return 'file';
      if (opfsSupported()) return 'opfs';
      return 'memory';
    },
    /* Remove leftover mc-save-* files from earlier crashed/closed sessions. */
    cleanupStale: function () {
      if (!opfsSupported()) return Promise.resolve();
      return root.navigator.storage.getDirectory().then(function (dir) {
        if (!dir || typeof dir.keys !== 'function' || typeof dir.removeEntry !== 'function') return;
        var it = dir.keys();
        var names = [];
        function next() {
          return it.next().then(function (r) {
            if (r.done) return names;
            if (r.value && r.value.indexOf('mc-save-') === 0) names.push(r.value);
            return next();
          });
        }
        return next().then(function (list) {
          var cutoff = Date.now() - 12 * 3600 * 1000;
          return Promise.all(list.map(function (n) {
            return dir.getFileHandle(n)
              .then(function (h) { return h.getFile(); })
              .then(function (f) {
                if (f.lastModified < cutoff) return dir.removeEntry(n);
              })
              .catch(function () {});
          }));
        });
      }).catch(function () {});
    },
    create: function (name) {
      var m = api.mode();
      if (m === 'file') return fileSink(name);
      if (m === 'opfs') return opfsSink(name);
      return memorySink(name);
    }
  };

  root.MediaSink = api;
})(window);
