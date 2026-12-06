# People photos

Drop a portrait in this folder and it is used. The file is matched to a person by name: `rythm-panchal.jpg`, or just the first name, `rythm.png`. A `"photo": "rythm.png"` on a contact or the helper in `agent/demo/scenario.json` names the file outright and wins. Plain file names only (jpg, jpeg, png, webp, avif). With no photo, the screen draws a monogram portrait.

Every photo goes through the same treatment in the browser (`web/lib/people.ts`): a square crop around the face, exposure levelled from the photo's own histogram, tones mapped onto the palette, grain, a soft edge. So a dim phone shot and a studio headshot sit in one set.

- **Framing.** A square picture with the head in the upper middle needs nothing. For anything else add `crop.json`: `{ "rythm.png": { "x": 0.5, "y": 0.4, "zoom": 1.6 } }`, where `x` and `y` say where the face is (fractions of width and height) and `zoom` tightens the crop.
- **Size.** 512px on the long side is plenty; keep files small.
- **The crowd.** Everyone photographed here except the requester also sits in the field's crowd, out of focus and unnamed, and comes into focus if the agent names them. The other faces in the crowd are drawn, not photographed, and are nobody.

Use photos you have the right to use, with the person's consent; nothing is fetched from the internet. The nine files here are the demo cast and people the requester knows. `adarsh.jpg` is Adarsh, cropped square from a portrait. `jimmy.jpg` is Jimmy Chung, cropped square around his face from a team photo.
