/** Spaces and comments, which may stand between the words of a program. */
const GAP = String.raw`(?:\s|/\*[\s\S]*?\*/|//[^\n]*(?:\n|$))*`;

/** import("…"), also with a comment in between, and its variants import.source("…") and import.defer("…"). */
const LOADING = new RegExp(String.raw`\bimport${GAP}[(.]|\bimportScripts\b`);

// scripts can change the methods of all regular expressions, but not these
const { apply } = Reflect;
const { exec } = RegExp.prototype;

/** This code would load other code when it runs. */
export const loadsCode = (code: string): boolean => apply(exec, LOADING, [code]) !== null;
