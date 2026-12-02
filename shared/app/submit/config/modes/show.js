export const showModeConfig = {
  heroDescription: "Submit a show, send a factual correction or missing metadata, share a listener review, or request creator verification.",
  cardTitle: "Submit a new show",
  cardDescription: "Add a show that is not listed yet.",
  cardIcon: "mode-show",
  introTitle: "New show",
  introDescription: "Start with a title and one reliable source. A maintainer screens submissions before source preparation and editorial review.",
  introIcon: "document",
  submitLabel: "Submit new show",
  footerNote: "Next: scope and duplicate check.",
  steps: [
    { title: "Screen", body: "A maintainer checks archive fit and possible duplicates." },
    { title: "Prepare", body: "If a show appears suitable, a maintainer may prepare source-backed details for review." },
    { title: "Editorial review", body: "A separate editorial decision determines whether the show is published." },
  ],
  railCards: [
    {
      title: "After you submit",
      icon: "clock",
      accent: true,
      items: [
        { title: "Receipt", description: "Your submission is saved for review; receipt is not acceptance.", icon: "check", accent: true },
        { title: "Screen", description: "A maintainer checks archive fit and possible duplicates.", icon: "magnify" },
        { title: "Prepare", description: "If suitable, a maintainer may prepare source-backed details for review.", icon: "spark" },
        { title: "Editorial decision", description: "A separate decision is made before publication.", icon: "shield" },
      ],
    },
    {
      title: "Helpful details",
      icon: "clipboard",
      description: "A title and reliable URL are enough to begin.",
      items: [
        { title: "Prefer an RSS feed or official site", description: "These give a maintainer a reliable starting point.", icon: "link", accent: true },
        { title: "Unknown is valid", description: "Leave optional facts blank instead of guessing.", icon: "info" },
        { title: "Editorial independence", description: "Inclusion never buys or changes an archive rating.", icon: "archive" },
      ],
      buttonLabel: "Ask the Archivist",
    },
  ],
};
