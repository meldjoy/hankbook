// Lets the OCR worker read its English model from eng-traineddata.js when the host
// cannot serve .gz files. Everything else is passed straight to tesseract.js's worker.
(function () {
  var realFetch = self.fetch.bind(self);
  self.fetch = function (url, opts) {
    var u = String(url);
    if (/eng\.traineddata\.gz$/.test(u)) {
      return realFetch(u, opts).then(function (r) {
        if (r.ok) return r;
        importScripts(u.replace(/eng\.traineddata\.gz$/, 'eng-traineddata.js'));
        var bin = atob(self.__yarnchiveEng);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Response(bytes);
      });
    }
    return realFetch(url, opts);
  };
  importScripts('worker.min.js');
})();
