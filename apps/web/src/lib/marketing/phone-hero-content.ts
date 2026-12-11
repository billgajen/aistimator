/**
 * T-242: the words and figures of the phone picture (components/marketing/home/PhoneHeroVisual.tsx), in one place,
 * so Home's first phone screen (T-241) and the sign-up page draw the same example: the hero demo's own default
 * example (interior painting: "How many rooms? 3", $1,200.00 in dollars; pounds at UK amounts on the UK twins).
 */
import { DEMO_BUSINESS_NAME, DEMO_PRIMARY_COLOR, type PlanCurrency } from '@qolumns/shared'
import { PHONE_HERO_PHOTO, type PhoneHeroContent } from '@/components/marketing/home/PhoneHeroVisual'
import { marketingExample } from '@/lib/marketing/examples'
import { exampleLocale } from '@/lib/marketing/example-money'
import { HERO_DEMO_FRAMES } from '@/lib/marketing/home-copy'

export function phoneHeroContent(currency: PlanCurrency): PhoneHeroContent {
  const demo = marketingExample(undefined, currency)
  return {
    businessName: DEMO_BUSINESS_NAME,
    primaryColor: DEMO_PRIMARY_COLOR,
    serviceName: demo.serviceName,
    question: demo.question,
    answer: demo.answer,
    customerName: demo.customerName,
    lines: demo.lines,
    total: demo.total,
    currency,
    locale: exampleLocale(currency),
    acceptNote: HERO_DEMO_FRAMES.acceptNote(DEMO_BUSINESS_NAME),
    estimateLabel: 'Your estimate',
    photoLine: 'photo added',
    photoSrc: PHONE_HERO_PHOTO.src,
  }
}
