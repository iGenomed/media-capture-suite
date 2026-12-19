/*
 * MediaSink v2.0.0
 * Destination for merged bytes.
 *  - Chromium (File System Access API): the user picks a real .mp4 and bytes
 *    stream straight to disk, so a 1.5 GiB video never sits in memory.
 *  - Firefox / unsupported: chunks accumulate in memory, then one Blob
 *    download. Warned in the UI because it is memory-bound.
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
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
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

  root.MediaSink = {
    supportsFilePicker: function () {
      return typeof root.showSaveFilePicker === 'function';
    },
    create: function (name) {
      if (typeof root.showSaveFilePicker === 'function') return fileSink(name);
      return memorySink(name);
    }
  };
})(window);
