// Two late modules that share one: each late chunk preloads the shared chunk, by the list Vite writes in.
export const start = () => Promise.all([import("./late.js"), import("./other.js")]);
start();
