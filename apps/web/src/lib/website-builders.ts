/**
 * T-227: "Add to your website": a few plain steps for each website builder and each look. Pure.
 * The menu names are the builders' own, as they were in December 2026.
 */
import type { WebsiteLook } from './embed-snippet'

export type BuilderId = 'wordpress' | 'wix' | 'squarespace' | 'shopify' | 'webflow' | 'gtm' | 'someone'

export const BUILDERS: Array<{ id: BuilderId; label: string }> = [
  { id: 'wordpress', label: 'WordPress' },
  { id: 'wix', label: 'Wix' },
  { id: 'squarespace', label: 'Squarespace' },
  { id: 'shopify', label: 'Shopify' },
  { id: 'webflow', label: 'Webflow' },
  { id: 'gtm', label: 'Google Tag Manager' },
  { id: 'someone', label: 'Someone else built it' },
]

type Steps = Record<WebsiteLook, string[]>

const STEPS: Record<Exclude<BuilderId, 'someone'>, Steps> = {
  wordpress: {
    floating: ['In WordPress, go to Plugins, Add New, and install the free "WPCode" plugin.', 'Open Code Snippets, then Header & Footer.', 'Paste the code into "Footer" and press Save.'],
    inline: ['Edit the page where the form should go.', 'Press + and add a "Custom HTML" block.', 'Paste the code into it and press Update.'],
    link: ['Edit the page and press + to add a "Buttons" block.', 'Type the button\'s words, for example "Get an instant quote".', 'Paste your link into the button\'s link box and press Update.'],
  },
  wix: {
    floating: ['In your site\'s dashboard, open Settings, then Custom Code.', 'Press "+ Add Custom Code" and paste the code.', 'Choose "All pages" and "Body - end", then press Apply. (Wix allows this on a paid plan with your own domain.)'],
    inline: ['In the Editor, press Add (+), then Embed Code, then "Embed HTML".', 'Choose "Code", paste the code and press Update.', 'Make the box full width and about 700 px tall, then Publish.'],
    link: ['In the Editor, press Add (+) and add a Button.', 'Press the link icon, choose "Web address" and paste your link.', 'Publish.'],
  },
  squarespace: {
    floating: ['Open Settings, then Advanced (or Developer tools), then Code Injection.', 'Paste the code into "Footer".', 'Press Save. (Code Injection needs a Core plan or higher.)'],
    inline: ['Edit the page and press "Add block".', 'Choose "Code", paste the code and switch off "Display source".', 'Press Save.'],
    link: ['Edit the page, press "Add block" and choose "Button".', 'Paste your link as the button\'s link.', 'Press Save.'],
  },
  shopify: {
    floating: ['Open Online Store, then Themes. Press "…" and "Edit code".', 'Open layout/theme.liquid and paste the code just above </body>.', 'Press Save.'],
    inline: ['Open Online Store, Themes, then Customize, on the page you want.', 'Add a section, choose "Custom Liquid" and paste the code.', 'Press Save.'],
    link: ['Open Online Store, then Navigation, then your main menu.', 'Press "Add menu item", name it "Get a quote" and paste your link.', 'Press Save.'],
  },
  webflow: {
    floating: ['Open Site settings, then Custom code.', 'Paste the code into "Footer code" and press Save.', 'Publish the site.'],
    inline: ['In the Designer, press Add (+) and drag a "Code Embed" onto the page.', 'Paste the code, then Save & Close.', 'Publish the site.'],
    link: ['Add a Button and open its settings.', 'Choose "URL" and paste your link.', 'Publish the site.'],
  },
  gtm: {
    floating: ['In Tag Manager, press New Tag, then "Custom HTML".', 'Paste the code.', 'Set the trigger to "All Pages", save, then Submit and Publish.'],
    inline: ['The form needs a spot on the page itself: ask for the first line of the code (the <div …>) to go where the form should be.', 'In Tag Manager, add a "Custom HTML" tag with the rest (the <script …>).', 'Set the trigger to "All Pages", save, then Submit and Publish.'],
    link: ['A button with your link needs no tag: add it to the page in your website builder.', 'If you cannot, use "Floating button" instead: it works from Tag Manager on every page.'],
  },
}

export function builderSteps(builder: BuilderId, look: WebsiteLook): string[] {
  return builder === 'someone' ? [] : STEPS[builder][look]
}

/** The ready message for a web person, with the code in it */
export function webPersonMessage(opts: { businessName: string; look: WebsiteLook; code: string; link: string }): string {
  const what =
    opts.look === 'floating'
      ? 'Could you add our instant-quote button to our website? Please paste this code on every page, just before </body> (or in the site\'s footer code box):'
      : opts.look === 'inline'
        ? 'Could you add our instant-quote form to our website? Please paste this code where the form should appear, for example on the contact page:'
        : 'Could you add a "Get an instant quote" button to our website? Please link it to:'
  return [
    'Hi,',
    '',
    what,
    '',
    opts.code,
    '',
    opts.look === 'link' ? 'Thanks,' : `It works on any site that allows HTML. If adding code isn't possible, a button linking to ${opts.link} does the same job.`,
    ...(opts.look === 'link' ? [] : ['', 'Thanks,']),
    opts.businessName,
  ].join('\n')
}
