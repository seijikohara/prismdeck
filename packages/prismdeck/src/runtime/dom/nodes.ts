/**
 * Node checks that hold for the nodes of any window. A deck can be mounted into the document
 * of an iframe or a pop-up, whose nodes are instances of that window's classes, so an
 * `instanceof` check against the classes of the runtime's own window misses them.
 */

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** Whether `target` is an element, of any window. */
export function isElement(target: EventTarget | null): target is Element {
  return target !== null && 'nodeType' in target && target.nodeType === Node.ELEMENT_NODE;
}

/** Whether `element` is an HTML element, of any window. */
export function isHtmlElement(element: Element): element is HTMLElement {
  return element.namespaceURI === HTML_NAMESPACE;
}
