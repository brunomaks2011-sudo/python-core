/**
 * Spaces and comments, which may stand between the words of a program. Scripts also know the
 * comments of old web pages, which begin with <!-- or --> and end with the line.
 */
const LINE = String.raw`[^\n\r\u2028\u2029]`;
const GAP = String.raw`(?:\s|/\*(?:[^*]|\*(?!/))*\*/|(?://|<!--|-->)${LINE}*(?!${LINE}))*`;

/** import("…"), also with a comment in between, and its variants import.source("…") and import.defer("…"). */
const LOADING = new RegExp(String.raw`\bimport${GAP}[(.]`);

// scripts can change the methods of all regular expressions, but not these
const { apply } = Reflect;
const { exec } = RegExp.prototype;

/** This code would load other code when it runs. */
export const loadsCode = (code: string): boolean => apply(exec, LOADING, [code]) !== null;
