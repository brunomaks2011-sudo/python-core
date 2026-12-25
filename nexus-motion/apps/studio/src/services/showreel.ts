/**
 * The film that comes with the app. Its project file is made from the scripts in
 * examples/projects (see build.mjs there) and is only loaded when someone opens it.
 */
import { parseProject, uid, type Project } from '@nexus/core';
import file from '../../../../examples/projects/Showreel.nexus?url';
import picture from '../../../../examples/projects/showreel.jpg?url';

export const SHOWREEL = {
  picture,
  about: '28 seconds in seven scenes, made of code and cut to its own music. Open it, press Space, and change any line of it.',
};

/** A copy of its own: saving one must not replace another. */
export async function readShowreel(): Promise<Project> {
  const res = await fetch(file);
  if (!res.ok) throw new Error(`The project file could not be loaded (${res.status}).`);
  return { ...parseProject(await res.text()), id: uid('prj') };
}
