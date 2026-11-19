'use strict'
// Explicit boundary replacement for economic fixtures. Authentication/body/rate policy
// is exercised with the real wrapper in bl12-boundary-focused.test.cjs.
function withPrivateRoute(_kind, handler) { return handler }
function forwardPrivateRequest(request, init = {}) { return new Request(request, init) }
class HttpBodyError extends Error { constructor(status,code){super(code);this.status=status;this.code=code} }
// Economic handlers receive decoded synthetic requests; real byte limits have their own suite.
async function readBoundedJson(request){ return request.json() }
module.exports = { withPrivateRoute, forwardPrivateRequest, HttpBodyError, readBoundedJson }
