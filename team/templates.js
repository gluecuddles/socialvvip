// First replies for leads. {name} {ref} {problem} are filled in automatically; edit [brackets] before sending.
window.LGB_TEMPLATES = {
  // Intake-form leads: they asked for help and agreed to be contacted.
  email: {
    _default: {
      subject: "Your request {ref}: next steps",
      body: "Hi {name},\n\nThanks for reaching out about this:\n\"{problem}\"\n\nI've read it and this is something we handle regularly. To give you an accurate plan and quote, could you reply with:\n1. Screenshots of any messages from the platform (please hide personal details)\n2. When it started and what you've tried so far\n3. A good time for a 15-minute call, if you'd prefer to talk\n\nPlease never send passwords or login codes; we will never ask for them.\n\nBest regards,\n[Your name]\n[Company] | [Phone / WhatsApp]"
    },
    fb_ads_recovery: {
      subject: "Your ad account request {ref}: next steps",
      body: "Hi {name},\n\nThanks for getting in touch about your ad account:\n\"{problem}\"\n\nTo assess it, please reply with:\n1. A screenshot of the restriction notice in Account Quality (hide personal details)\n2. Your approximate monthly ad spend and the products you advertise\n3. Any appeals already submitted and their result\n\nWe'll come back with an honest assessment, the plan and the fee. Nobody can guarantee Meta's decision, but a well-prepared request makes a real difference.\n\nPlease never send passwords or login codes.\n\nBest regards,\n[Your name]\n[Company] | [Phone / WhatsApp]"
    },
    reputation: {
      subject: "Your review request {ref}: next steps",
      body: "Hi {name},\n\nThanks for reaching out about the reviews:\n\"{problem}\"\n\nPlease send the link to your business profile and point out the reviews you believe break the platform's rules (e.g. never a customer, posted in a burst). We'll check each one against the platform's policy and tell you honestly which can be disputed and how we'd respond to the rest.\n\nBest regards,\n[Your name]\n[Company] | [Phone / WhatsApp]"
    }
  },
  // Public-post leads: no permission yet. Reply publicly, by hand, and disclose.
  public: "{reply}\n\n(Disclosure: I work with a team that helps with this professionally. Happy to share more if useful, but no pressure.)"
};
