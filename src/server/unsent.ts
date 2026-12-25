// Pictures kept and not sent yet, in the models and in the open tour: signing out would throw them away, so the account menu asks first.
export const unsent = { models: 0, tour: 0 };
export const unsentCount = () => unsent.models + unsent.tour;
/** Opens the list where they are (ShotsTool.tsx, useTour.tsx). */
export const showUnsent = () => window.dispatchEvent(new Event("ifm-photos"));
