export const NPC_TOKEN_SIZES = Object.freeze({ medium: 1024, high: 1536, '2k': 2048 });
export const NPC_TOKEN_PROMPT = `Using IMAGE 1, the full body character image, create a circular dynamic portrait close-up. Focus on the face and upper torso, keeping facial features, species, skin, markings, clothing and design consistent with IMAGE 1. Follow the requested viewing angle, pose and lighting within this framing. Choose any unspecified details to express the character's personality.

Frame the composition inside a themed uniform circular frame, with the entire circular frame visible and a small clear margin on every side. Add a shallow depth of field background INSIDE the circle. Highly detailed fantasy illustration, cinematic lighting, sharp focus on the face.

IMPORTANT: Outside the circular frame use a fully transparent alpha channel, without a solid background, shadows, objects or a painted checkerboard. Keep the character, circular frame and background INSIDE the circle fully opaque, including white details. Do not cut any part of the frame out of the image.

Square 1:1 composition. No text, labels or collage. Preserve the character image's painterly style and color palette.`;
