/**
 * The directory in Connections: services that run a tool server (MCP) of their own.
 *
 * WHAT IS IN IT. Only official addresses, published by the service itself, that answered as a connector when this list
 * was last checked (30 December 2026). `sign-in` means the service lets a new app introduce itself, so one click opens
 * its own sign-in page. `key` means it does not, so the owner pastes a key made there. `none` needs neither.
 * An address can only be used from here as it is written: the dashboard sends the id, never the address.
 *
 * The descriptions and examples are ours. The logos are the ones the app already carries
 * for the app of the same id (ui/public/app-icons).
 */
export const CONNECTOR_CATEGORIES = ['Work', 'Sales', 'Money', 'Meetings', 'Code and data', 'Websites and design'] as const;
export type ConnectorCategory = typeof CONNECTOR_CATEGORIES[number];
export type CatalogEntry = {
  id: string; name: string; url: string; category: ConnectorCategory; access: 'sign-in' | 'key' | 'none';
  /** Its picture in ui/public/app-icons. */
  logo: string;
  /** One line under the name. */
  line: string;
  /** What a person could ask Pillow for once it is connected. */
  ask: readonly string[];
  /** For `key`: the header it goes in, and the page of the service where it is made. */
  key?: { header: string; prefix: string; page: string; hint: string };
  /** Shown first while nothing is searched. */
  popular?: true;
};

export const CONNECTOR_CATALOG: readonly CatalogEntry[] = [
  { id: 'notion', name: 'Notion', logo: 'notion-3a572765.webp', url: 'https://mcp.notion.com/mcp', category: 'Work', access: 'sign-in', popular: true,
    line: 'Find, read and write pages and databases',
    ask: ['Summarise the page about our pricing', 'Add these notes to my meetings database', 'What did we decide about hiring?'] },
  { id: 'clickup', name: 'ClickUp', logo: 'clickup-f2bd4187.webp', url: 'https://mcp.clickup.com/mcp', category: 'Work', access: 'sign-in',
    line: 'Create, find and update tasks and docs',
    ask: ['Which tasks are due this week?', 'Make a task from this message', 'Summarise the onboarding doc'] },
  { id: 'todoist', name: 'Todoist', logo: 'todoist-f17ac4b5.webp', url: 'https://ai.todoist.net/mcp', category: 'Work', access: 'sign-in',
    line: 'Add, find and finish tasks',
    ask: ['What is due today?', 'Add milk to my shopping list', 'Move everything overdue to Friday'] },
  { id: 'jira-cloud', name: 'Jira and Confluence', logo: 'jira-cloud-4fbf1f17.webp', url: 'https://mcp.atlassian.com/v1/mcp', category: 'Work', access: 'sign-in',
    line: 'Find and update issues and pages',
    ask: ['Which issues are assigned to me?', 'Summarise this Confluence page', 'Make a bug report from these notes'] },
  { id: 'airtable', name: 'Airtable', logo: 'airtable-6a87bc0f.webp', url: 'https://mcp.airtable.com/mcp', category: 'Work', access: 'sign-in',
    line: 'Read and update bases and records',
    ask: ['Show records without an owner', 'Add this person to my contacts base', 'Which orders are still open?'] },
  { id: 'monday', name: 'monday.com', logo: 'monday-e3cbde23.webp', url: 'https://mcp.monday.com/mcp', category: 'Work', access: 'sign-in',
    line: 'Read and update boards and items',
    ask: ['What is late on the launch board?', 'Add a task for the photos', 'Give me the status of every project'] },
  { id: 'dropbox', name: 'Dropbox', logo: 'dropbox-e9030443.webp', url: 'https://mcp.dropbox.com/mcp', category: 'Work', access: 'sign-in',
    line: 'Find and read files and folders',
    ask: ['Find the signed contract', 'What is new in the shared folder?', 'Summarise this report'] },
  { id: 'typeform', name: 'Typeform', logo: 'typeform-89979723.webp', url: 'https://api.typeform.com/mcp', category: 'Work', access: 'sign-in',
    line: 'Read forms and the answers people gave',
    ask: ['What did people answer this week?', 'Which question do most people skip?', 'List my open forms'] },
  { id: 'jotform', name: 'Jotform', logo: 'jotform-7bcda7f4.webp', url: 'https://mcp.jotform.com', category: 'Work', access: 'sign-in',
    line: 'Create forms and read submissions',
    ask: ['Show me the new submissions', 'Make a form for event sign-ups', 'Who has not filled in the form?'] },
  { id: 'attio', name: 'Attio', logo: 'attio-745434bc.webp', url: 'https://mcp.attio.com/mcp', category: 'Sales', access: 'sign-in', popular: true,
    line: 'Find and update people and deals',
    ask: ['Who did I last speak to at this company?', 'Add a note to this deal', 'Which deals went quiet?'] },
  { id: 'close', name: 'Close', logo: 'close-d6ef0cee.webp', url: 'https://mcp.close.com/mcp', category: 'Sales', access: 'sign-in',
    line: 'Search leads, calls and follow-ups',
    ask: ['Which leads need a follow-up today?', 'Summarise my last call with them', 'Find leads in Amsterdam'] },
  { id: 'apollo', name: 'Apollo', logo: 'apollo-5f93664f.webp', url: 'https://mcp.apollo.io/mcp', category: 'Sales', access: 'sign-in',
    line: 'Find companies and contacts',
    ask: ['Find ten agencies in Berlin', 'Who runs marketing at this company?', 'Look up this contact'] },
  { id: 'intercom', name: 'Intercom', logo: 'intercom-094a30eb.webp', url: 'https://mcp.intercom.com/mcp', category: 'Sales', access: 'sign-in',
    line: 'Search customer conversations and contacts',
    ask: ['What do customers complain about most?', 'Find the conversation about refunds', 'Who asked for an export?'] },
  { id: 'klaviyo', name: 'Klaviyo', logo: 'klaviyo-bc56550b.webp', url: 'https://mcp.klaviyo.com/mcp', category: 'Sales', access: 'sign-in',
    line: 'Read campaigns, lists and results',
    ask: ['How did the last campaign do?', 'Which list grows fastest?', 'Compare my last two emails'] },
  { id: 'lemlist', name: 'lemlist', logo: 'lemlist-f99aa730.webp', url: 'https://app.lemlist.com/mcp', category: 'Sales', access: 'sign-in',
    line: 'Read campaigns, leads and replies',
    ask: ['Which campaign gets most replies?', 'Who answered yesterday?', 'List leads that opened but did not reply'] },
  { id: 'stripe', name: 'Stripe', logo: 'stripe-8be1a653.webp', url: 'https://mcp.stripe.com', category: 'Money', access: 'sign-in', popular: true,
    line: 'Look up customers, payments and invoices',
    ask: ['Which invoices are overdue?', 'How much came in last month?', 'Find the last payment from this customer'] },
  { id: 'square', name: 'Square', logo: 'square-0517ffa0.webp', url: 'https://mcp.squareup.com/mcp', category: 'Money', access: 'sign-in',
    line: 'Look up orders, payments and items',
    ask: ['What sold best this week?', 'Find this payment', 'List items that are out of stock'] },
  { id: 'granola', name: 'Granola', logo: 'granola-1535ff98.webp', url: 'https://mcp.granola.ai/mcp', category: 'Meetings', access: 'sign-in', popular: true,
    line: 'Search your meeting notes',
    ask: ['What did we agree on with the client?', 'List my open action points', 'Summarise this week\'s meetings'] },
  { id: 'fireflies-ai', name: 'Fireflies', logo: 'fireflies-ai-0fa8a94b.webp', url: 'https://api.fireflies.ai/mcp', category: 'Meetings', access: 'sign-in',
    line: 'Search transcripts and summaries of calls',
    ask: ['Find the call where we talked about price', 'What were the action points?', 'Who spoke most?'] },
  { id: 'calendly', name: 'Calendly', logo: 'calendly-2b1a191d.webp', url: 'https://mcp.calendly.com', category: 'Meetings', access: 'sign-in',
    line: 'See and manage bookings and event types',
    ask: ['Who booked a call this week?', 'Is anyone booked on Friday?', 'Send me my booking link'] },
  { id: 'cal-com', name: 'Cal.com', logo: 'cal-com-403fcfef.webp', url: 'https://mcp.cal.com/mcp', category: 'Meetings', access: 'sign-in',
    line: 'See and manage bookings',
    ask: ['What is booked tomorrow?', 'Move my call with Sam', 'Which event types do I have?'] },
  { id: 'linear', name: 'Linear', logo: 'linear-9f9f1c99.webp', url: 'https://mcp.linear.app/mcp', category: 'Code and data', access: 'sign-in', popular: true,
    line: 'Create, find and update issues and projects',
    ask: ['Make an issue for the login bug', 'What is still open in this cycle?', 'Move my finished issues to Done'] },
  { id: 'github', name: 'GitHub', logo: 'github-8b479dda.webp', url: 'https://api.githubcopilot.com/mcp/', category: 'Code and data', access: 'key', popular: true,
    line: 'Read code, issues and pull requests',
    key: { header: 'Authorization', prefix: 'Bearer ', page: 'https://github.com/settings/personal-access-tokens', hint: 'Personal access token' },
    ask: ['Which pull requests wait for my review?', 'Summarise what changed this week', 'Open an issue with these steps'] },
  { id: 'supabase', name: 'Supabase', logo: 'supabase-d9da9263.webp', url: 'https://mcp.supabase.com/mcp', category: 'Code and data', access: 'sign-in',
    line: 'Look into projects, tables and logs',
    ask: ['How many people signed up this week?', 'Show the errors from today', 'Which tables do I have?'] },
  { id: 'posthog', name: 'PostHog', logo: 'posthog-6d8fb843.webp', url: 'https://mcp.posthog.com/mcp', category: 'Code and data', access: 'sign-in',
    line: 'Ask about product usage and flags',
    ask: ['How many people used the export?', 'Where do people drop off?', 'Which flags are on?'] },
  { id: 'mixpanel', name: 'Mixpanel', logo: 'mixpanel-b1b1465a.webp', url: 'https://mcp.mixpanel.com/mcp', category: 'Code and data', access: 'sign-in',
    line: 'Ask about events and funnels',
    ask: ['How did sign-ups change this month?', 'Which step loses most people?', 'What do active users do first?'] },
  { id: 'netlify', name: 'Netlify', logo: 'netlify-02c6bc44.webp', url: 'https://netlify-mcp.netlify.app/mcp', category: 'Code and data', access: 'sign-in',
    line: 'See and manage sites and deploys',
    ask: ['Did the last deploy work?', 'List my sites', 'Why did the build fail?'] },
  { id: 'hugging-face', name: 'Hugging Face', logo: 'hugging-face-1dc89d57.webp', url: 'https://huggingface.co/mcp', category: 'Code and data', access: 'none',
    line: 'Search models, datasets and papers',
    ask: ['Find a small speech model', 'What is this dataset about?', 'Which papers came out on this?'] },
  { id: 'exa', name: 'Exa', logo: 'exa-b7aba34b.webp', url: 'https://mcp.exa.ai/mcp', category: 'Code and data', access: 'none',
    line: 'Search the web for research',
    ask: ['Find recent articles on this topic', 'Look up this company', 'Find pages similar to this one'] },
  { id: 'webflow', name: 'Webflow', logo: 'webflow-3d347a74.webp', url: 'https://mcp.webflow.com/mcp', category: 'Websites and design', access: 'sign-in',
    line: 'Read and edit sites, pages and content',
    ask: ['List the pages of my site', 'Change the title of this page', 'Add a blog post draft'] },
  { id: 'wordpress', name: 'WordPress.com', logo: 'wordpress-255448ec.webp', url: 'https://public-api.wordpress.com/wpcom/v2/mcp/v1', category: 'Websites and design', access: 'sign-in',
    line: 'Read posts, comments and site stats',
    ask: ['Which post did best this month?', 'Show new comments', 'List my drafts'] },
  { id: 'gamma', name: 'Gamma', logo: 'gamma-e9560cda.webp', url: 'https://mcp.gamma.app/mcp', category: 'Websites and design', access: 'sign-in',
    line: 'Make decks, documents and pages',
    ask: ['Make a deck from these notes', 'Turn this into a one-page document', 'Make a short pitch'] },
];

export const catalogEntry = (id: string): CatalogEntry | null => CONNECTOR_CATALOG.find((entry) => entry.id === id) ?? null;
