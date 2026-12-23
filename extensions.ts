/** Backward-compatible host/metadata surface for external consumers and tests.
 * The Demo sidebar imports data directly so reading a title cannot start the
 * complete, eager Standard React host. */
export { host } from 'virtual:reactive-md/host';
export { extensionExamples as examples } from './src/content/extension-examples';
