// The types of assetmodel.mjs, for the game's own use of it (the setup reads it as plain JavaScript).
export declare const strip: (s: string) => string;
/** a model with its parents merged; `load(name)` gives the JSON of a model, or null */
export declare function resolveModel(name: string, load: (name: string) => any): any;
/** a block state definition read: its variants (with the models they name) or its multipart; the model names go in `modelNames` */
export declare function blockstateOf(bs: any, modelNames: Set<string>): any;
/** an item definition read: the models it shows and how they are picked; `d` is [block, stack size, name] */
export declare function itemOf(def: any, d: [string | null, number, string], tintColor: (tint: any) => number, modelNames: Set<string>): any;
