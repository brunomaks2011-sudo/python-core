/**
 * How large texts are. Only the app can tell, because it has the fonts, and it cannot be
 * asked while a script runs. So a script goes on with a guess; when it has ended the app
 * measures what was guessed, and runs it again with the true sizes (see ScriptRuntime).
 */
import { guessTextBox, textKey, type Box, type TextLook } from '@nexus/core';

/** Ends a run that would only do long calculations with guesses. */
class Unmeasured extends Error {
  constructor() {
    super('The sizes of texts are not known yet');
    this.name = 'Unmeasured';
  }
}

export class Ruler {
  private readonly guessed = new Map<string, TextLook>();

  /** `ask`: somebody measures what is guessed. Otherwise the guesses have to do. */
  constructor(
    private readonly known: Readonly<Record<string, Box>> = {},
    private readonly ask = false,
  ) {}

  readonly text = (look: TextLook): Box => {
    const key = textKey(look);
    if (Object.hasOwn(this.known, key)) return this.known[key];
    if (this.ask) this.guessed.set(key, look);
    return guessTextBox(look);
  };

  /** There were sizes to guess that somebody will measure. */
  get guesses(): boolean {
    return this.guessed.size > 0;
  }

  /** What the app has to measure before the result counts. */
  get wants(): TextLook[] | undefined {
    return this.guesses ? [...this.guessed.values()] : undefined;
  }

  /** For what takes long: go on only if all sizes are true. */
  settle(): void {
    if (this.guesses) throw new Unmeasured();
  }
}
