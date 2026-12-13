// A page translated anyway (2026-12-13): the page says translate="no" (index.html) and Chrome keeps it, but another
// translator (an extension, another browser's) may still rewrite the text - it moves React's text nodes into its
// own <font> wrappers, and React, removing or inserting next to a node that is no longer where it put it, throws
// and the whole interface goes blank. A node that is not this parent's child is left alone instead (the known
// guard - React issue 11538); the interface stays and shows what the translator made of it.
if (typeof Node === 'function' && Node.prototype) {
  const removeChild = Node.prototype.removeChild
  Node.prototype.removeChild = function (child) {
    if (child.parentNode !== this) return child
    return removeChild.call(this, child)
  }
  const insertBefore = Node.prototype.insertBefore
  Node.prototype.insertBefore = function (node, reference) {
    if (reference && reference.parentNode !== this) return node
    return insertBefore.call(this, node, reference)
  }
}
