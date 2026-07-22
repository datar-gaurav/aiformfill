/// <reference types="vite/client" />

// crxjs: importing a module with a `?script` query resolves to the built file's path,
// suitable for chrome.scripting.executeScript({ files: [path] }). See design.md §12.
declare module '*?script' {
  const fileName: string;
  export default fileName;
}
