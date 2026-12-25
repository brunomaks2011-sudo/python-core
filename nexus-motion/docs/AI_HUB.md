# AI Hub

The AI Hub turns descriptions into scenes, animation, effects, code, pictures, sound and video. Open it with **AI ▸ Open AI Hub** (Ctrl J, on a Mac ⌘ J).

**Everything it makes stays editable.** You get layers, keyframes, scripts, shaders and files, the same material you would make by hand. Every result is one step to undo.

The AI is optional. All other parts of the studio work without it, and so do the templates on the hub's start page.

## Connect a service

You bring your own account. Open **Settings ▸ AI Providers**, paste a key and press **Connect**. **Check** asks the service which models your account can use.

| Service | Used for | Environment variable |
|---|---|---|
| Anthropic (Claude) | Scenes, animation, effects, code | `ANTHROPIC_API_KEY` |
| OpenAI | The same, and pictures | `OPENAI_API_KEY` |
| Google Gemini | The same, pictures, video | `GEMINI_API_KEY` |
| Replicate | Pictures, video, music | `REPLICATE_API_TOKEN` |
| Runway | Video, pictures, sound effects | `RUNWAYML_API_SECRET` |
| OpenAI-compatible endpoint | What your server offers | `NEXUS_COMPATIBLE_API_KEY` |

- **Claude without a key.** Run `ant auth login` in a terminal, then open the settings again.
- **Keys from the environment.** Set the variables, or copy [`.env.example`](../.env.example) to `.env`.
- **In a browser,** Replicate and Runway only work while the studio runs on your computer (`npm run dev:web` or `npm start`), because they do not answer web pages.

How keys are kept, and what is sent to a service, is in [Security](SECURITY.md#ai-services).

### Models on your own computer

Ollama, LM Studio, vLLM, OpenRouter and many others speak the same language as OpenAI. Fill in the card **OpenAI-compatible endpoint**:

| Field | Example for Ollama |
|---|---|
| Address | `http://localhost:11434/v1` |
| Model | The name of an installed model |

Then press **Save server**. A key is only needed if the server asks for one. Small models often fail at whole scenes, but help well with expressions and short macros.

## Choose a model

The button next to the send button shows the model. Click it to choose another one, or type the name of a model that is not in the list.

**Effort** sets how long the model thinks before it answers. Medium is a good start. Raise it when a scene is complicated.

One choice counts for scenes, animation, effects and code. Switch off **Use one model for scenes, animation, effects and code** in the settings to choose for each of them. The project remembers the choice too.

## Scenes

Describe what happens on screen. You get a script that builds the whole animation.

> Logo sting for "NORTHLIGHT": thin lines draw a compass star, then the name fades in below. Dark blue, warm white, 5 seconds.

What helps:

- Say what appears, in which order, and how it moves.
- Put texts in quotes.
- Name colors, mood and length.
- Attach a picture, a frame of your film or a file of the project as a reference.

The choice below the text says where the result goes: into the open composition, into a new one, or into a scene that is already there. A new composition can have another size and length.

**To change a scene, just go on writing:** "slower", "make the star gold", "add a tagline". The model changes its script. What you have edited by hand in the Properties panel or in the timeline stays, see [Code and hand edits](SCRIPTING.md#code-and-hand-edits).

**Improve** lets the model look at frames of its own scene and correct what is wrong with them.

## Animate

Select layers, move the playhead to where the motion should begin, and say how they should move. The result is keyframes and expressions. **Edit as macro** keeps the code, to run it again on other layers.

## Effect

Describe a look. You get one of three things, or let the model decide:

| Choice | Result |
|---|---|
| Effect on the selection | A GLSL effect with its own settings |
| Generated picture | A shader layer |
| System of layers | A script that makes many layers |

Settings of an effect are in the Properties panel, and they can be animated. The shader is open to you under **Code**.

## Code

Questions and changes for the file in the code editor. The file goes along with your message, unless you switch that off.

Suggested code is tried out first. Then you compare it with yours, and **Apply** takes it over. When a script fails, the message in the code panel has a **Fix with AI** button.

## Assets

| Kind | Result |
|---|---|
| Image | A picture of anything |
| Background | A calm picture with room for text |
| Texture | A surface that can be tiled |
| Cutout | One subject on a transparent background |
| Vector | An SVG drawing, written by the code model |
| Sound | Sound effects or music, depending on the model |

**Improve prompt** turns a rough idea into a full description. Up to four pictures can be made at once, and reference pictures show the style.

Requests run in the background, so you can go on working. Results become files of the project and remember their prompt. **Add** puts one into the composition, or drag it to the picture or the timeline.

## Video

Describe a clip, give it a start frame, or both. The start frame can be the picture in the viewer, so a scene from the studio can go on as a generated clip. A picture from **Assets** can be animated in the same way.

Clips take a few minutes. If you close the project, they are picked up when you open it again, as long as the service still keeps them.

## The style guide

Colors, fonts and manner of a project, in your own words. It goes along with every request, so that everything fits together:

> Palette: #0B0D12 background, #00E5FF accent, off-white text.
> Type: Inter for text, Space Grotesk for headlines.
> Motion: calm, long ease-outs, no bouncing.

## Earlier requests

The clock button lists every request of the project with its service and model. You can use a prompt again, open the script or file that came of it, or copy the code.

## What happens with a request

1. The studio describes the composition: size, layers, values, keyframes, effects, names of files. Media files are not sent.
2. The model answers while you watch. You can stop it at any time.
3. The answer is tried out in the [sandbox](SECURITY.md#code), on a copy of the project. For a scene, frames are drawn and looked at.
4. If something does not work, the error goes back to the model. It gets two more attempts.
5. What works is added to the project, as one step to undo. What does not work is offered to you as code, to repair it by hand.

## Costs

The services charge your account. The studio adds nothing.

The bar shows how many tokens the conversation has used. A long one costs more per message, so start a **New** one for a new topic. **Refine visuals** asks for more polished scenes and uses more tokens. A lower effort uses fewer.

## When something goes wrong

| What you see | What helps |
|---|---|
| "The API key was rejected" | Copy the key again |
| "The account has no credit or quota left" | Add credit at the service. A subscription to a chat app usually does not include the API |
| "…does not accept requests from web pages" | Use the desktop app, or run the studio on your computer |
| The compatible server cannot be reached | Is it running, and does the address end in `/v1`? In a browser the server also has to allow requests from web pages |
| "The last version did not work" | Press **Open the code anyway** and look at the marked line, choose a higher effort, or ask for less at once |
| A model is missing | Press **Check** in the settings. New models appear by themselves, others need a request to the service |
| The model declines | For Claude, another model may take over by itself. Otherwise say it differently |

## Other services

[Architecture ▸ An AI service](ARCHITECTURE.md#an-ai-service) shows how to connect a service with an interface of its own.
