export const creatorVerificationModeConfig = {
  heroDescription: "Submit a show, send a factual correction or missing metadata, share a listener review, or request creator verification.",
  cardTitle: "Creator verification",
  cardDescription: "Confirm your connection and share official evidence.",
  cardIcon: "mode-creator",
  introTitle: "Creator verification",
  introDescription: "Request confirmation of your connection to the selected show. Tell us your role and include useful evidence from an official source when available.",
  introIcon: "shield",
  submitLabel: "Request creator verification",
  footerNote: "Next: a maintainer checks your connection and may follow up.",
  steps: [
    { title: "Request", body: "Choose one show, describe your role, and provide evidence." },
    { title: "Verify", body: "A maintainer checks that factual connection and may ask for clarification." },
    { title: "Update", body: "Accepted factual metadata is updated manually." },
  ],
  railCards: [
    {
      title: "After you submit",
      icon: "clock",
      accent: true,
      items: [
        { title: "Verify", description: "We check your association using the selected proof method.", icon: "shield", accent: true },
        { title: "Follow up", description: "We may contact you if the evidence needs clarification.", icon: "team" },
        { title: "Update", description: "Accepted factual metadata is applied manually.", icon: "document" },
      ],
    },
    {
      title: "Verification boundaries",
      icon: "info",
      description: "Verification applies to the selected show and the role you describe. It does not verify all of a creator's or organization's work.",
      items: [
        { title: "Useful evidence", description: "An official-domain email, show or studio site, official profile, or press kit can help confirm your connection.", icon: "link", accent: true },
        { title: "Official links are optional", description: "Add them only when they should be confirmed or updated.", icon: "check" },
        { title: "Ratings stay independent", description: "Verification does not imply endorsement or editorial control.", icon: "archive" },
      ],
      buttonLabel: "Ask the Archivist",
    },
  ],
};
