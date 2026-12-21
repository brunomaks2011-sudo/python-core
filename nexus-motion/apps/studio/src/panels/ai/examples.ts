import type { ChatMode } from '../../services/ai/threads';

export const INTRO: Record<ChatMode, { title: string; about: string; placeholder: string; examples: string[] }> = {
  scene: {
    title: 'Describe a scene',
    about: 'You get a script that builds the whole animation: layers, keyframes, effects and 3D. Change it with follow-up messages, in the code editor or by hand in the timeline.',
    placeholder: 'What should happen on screen?',
    examples: [
      'Logo sting for “NORTHLIGHT”: thin lines draw a compass star, then the name fades in below',
      'Kinetic typography: “MAKE IT MOVE”, one word at a time, bold colours, hard cuts',
      'Bar chart of four quarters (24, 38, 31, 52) with counting numbers and a short headline',
      'Seamless loop: low sun over a neon grid with slow drifting stars',
    ],
  },
  animation: {
    title: 'Say how it should move',
    about: 'Select layers and describe the motion in your own words. The result is ordinary keyframes and expressions, and one undo step takes it back.',
    placeholder: 'How should the selection move?',
    examples: ['Bounce in from below, overshoot a little, then settle', 'Stagger all text layers in from the left with a soft fade', 'Float gently up and down forever', 'Fade everything out during the last second'],
  },
  effect: {
    title: 'Describe a look',
    about: 'Get shaders for the selected layers, generated pictures, or systems of many layers. Their settings appear in the Properties panel and can be keyframed.',
    placeholder: 'Which look do you want?',
    examples: ['Heat haze that gets stronger towards the bottom', 'Slow aurora in teal and violet as a background', 'Old VHS tape with tracking errors and colour bleed', 'A swarm of small glowing rings that orbit the centre'],
  },
  code: {
    title: 'Ask about your code',
    about: 'The file open in the code editor goes along with your message. Suggested changes are tested first, and you compare them with your version before you accept them.',
    placeholder: 'Ask a question or describe a change',
    examples: ['How do I make layers start one after another?', 'Write a macro that puts the selected layers in a circle', 'Add an audio-style pulse to the biggest layer with an expression'],
  },
};

export const CODE_ACTIONS: Array<{ label: string; prompt: string; needsProblem?: boolean }> = [
  { label: 'Explain', prompt: 'Explain what this code does on screen, step by step.' },
  { label: 'Fix', prompt: 'Find out why this code does not work as intended and fix it.', needsProblem: true },
  { label: 'Optimize', prompt: 'Make this code faster and simpler without changing what it looks like. Say what was slow.' },
  { label: 'Comment', prompt: 'Add short comments that help someone else change this code. Do not change what it does.' },
];
