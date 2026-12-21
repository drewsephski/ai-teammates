import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import localFont from "next/font/local"
import { auth } from "@clerk/nextjs/server"
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  GlobeIcon,
  MonitorIcon,
} from "lucide-react"

import { Snowfall, SnowToggle } from "@/components/snowfall"
import { AppChoice } from "@/components/landing/bot/app-choice"
import { BotMark } from "@/components/landing/bot/bot-mark"
import { BotNavigation } from "@/components/landing/bot/navigation"
import { BotChatDemo } from "@/components/landing/bot/chat-demo"
import { BotFeatures } from "@/components/landing/bot/features"
import { CompareToggle } from "@/components/landing/bot/compare-toggle"
import { RoleShowcase } from "@/components/landing/bot/role-showcase"
import { BotFaq } from "@/components/landing/bot/faq"
import { FeatureVote } from "@/components/landing/bot/feature-vote"
import { HowItWorksSteps } from "@/components/landing/bot/how-it-works-steps"
import { GetStartedButton } from "@/components/landing/bot/get-started-button"
import { AccountPricing } from "@/components/account-pricing"
import { LandingPricing } from "@/components/landing/pricing"
import { HalftoneWordmark } from "@/components/landing/halftone-wordmark-footer"
import styles from "@/components/landing/bot/bot-landing.module.css"
import pulse from "@/components/landing/bot/pulse.module.css"
import { JsonLd } from "@/components/json-ld"
import { homeJsonLd } from "@/lib/marketing/json-ld"
import { comparisons, definitionShort } from "@/lib/marketing/content"
import { pulseName, pulsePath } from "@/lib/marketing/pulse"
import { guidePages } from "@/lib/marketing/seo-pages"
import { useCases } from "@/app/use-cases/use-cases-data"
import { loadFeatureVotes } from "@/queries/feature-votes"
import { brandName, siteDescription, socialImage } from "@/lib/marketing/site"

const botFont = localFont({
  src: "../public/landing/bot/display.woff2",
  variable: "--font-bot",
  weight: "200 800",
  display: "swap",
})

const homeTitle = "Krafty — AI agents that do the work and ask before sending"
const homeDescription = siteDescription

export const metadata: Metadata = {
  title: { absolute: homeTitle },
  description: homeDescription,
  alternates: { canonical: "/", types: { "text/markdown": "/md" } },
  openGraph: {
    url: "/",
    title: homeTitle,
    description: homeDescription,
    siteName: brandName,
    type: "website",
    locale: "en_US",
    images: [{ ...socialImage, type: "image/jpeg" }],
  },
}

// Streams in after the rest of the page, so the poll's database read never
// holds up the first paint.
async function FeatureVoteResults() {
  return <FeatureVote initialVotes={await loadFeatureVotes()} />
}

export default async function LandingPage() {
  const { isAuthenticated } = await auth()
  const appHref = (destination: string) =>
    isAuthenticated
      ? destination
      : `/sign-in?redirect_url=${encodeURIComponent(destination)}`
  const workspaceHref = appHref("/workspace")
  const plansHref = isAuthenticated ? "/pricing" : "#pricing"
  const startHref = isAuthenticated
    ? "/workspace"
    : "/sign-up?redirect_url=%2Fworkspace"

  return (
    <div className={`${styles.landing} ${botFont.variable}`} id="top">
      <JsonLd data={homeJsonLd()} />
      <a className={styles.skip} href="#main">
        Skip to content
      </a>
      <Snowfall className={styles.snowfall} />
      <BotNavigation workspaceHref={workspaceHref} offerApp>
        <SnowToggle className={styles.snowToggle} />
      </BotNavigation>
      <aside className={pulse.banner} aria-label={`New: ${pulseName}`}>
        <Link href={pulsePath} className={pulse.bannerLink}>
          <span className={pulse.bannerTag}>New</span>
          <span>
            Project managers: meet {pulseName}
            <span className={pulse.bannerExtra}>
              , your coordinator for Google Sheets and Gmail
            </span>
          </span>
          <span className={pulse.bannerCta}>
            See the PM experience <ArrowRightIcon aria-hidden />
          </span>
        </Link>
      </aside>
      <main id="main">
        <section
          className={`${styles.container} ${styles.hero} ${styles.heroAfterBanner}`}
          aria-labelledby="hero-title"
        >
          <Link
            href={workspaceHref}
            prefetch={false}
            className={styles.announcement}
          >
            <strong>Krafty Bot is live</strong>
            <span className={styles.announcementExtra}>
              · Give it your first task
            </span>
            <ArrowUpRightIcon />
          </Link>
          <h1 id="hero-title" className={styles.heroTitle}>
            <span className={styles.heroTitlePrimary}>
              AI that does the work
            </span>{" "}
            <span className={styles.heroTitleBrand}>
              <BotMark
                className={styles.heroMark}
                color="#efe7dc"
                sequence="hero"
                dimensional
              />
              Krafty Bot
            </span>
          </h1>
          <p className={styles.heroCopy}>
            Tell Krafty what you need. It gets to work and asks before sending
            anything.
          </p>
          <div className={styles.actions}>
            <GetStartedButton
              offerApp
              href={startHref}
              label={
                isAuthenticated ? "Open your workspace" : "Try Krafty free"
              }
            />
            <a href="#pricing" className={styles.secondaryButton}>
              See pricing
            </a>
          </div>
          <div className={styles.heroPreview} data-nosnippet>
            <BotChatDemo workspaceHref={workspaceHref} />
          </div>
        </section>
        <section
          id="what-is-krafty-bot"
          className={`${styles.container} ${styles.section} ${styles.explain}`}
          aria-labelledby="what-is-title"
        >
          <div className={styles.explainIntro}>
            <h2 id="what-is-title">What is Krafty Bot?</h2>
            <p className={styles.explainLede}>{definitionShort}</p>
            <Link href="/how-it-works" className={styles.textLink}>
              See how it works <ArrowRightIcon size={16} />
            </Link>
            <Link href="/ai-teammates" className={styles.textLink}>
              What makes a Bot a teammate <ArrowRightIcon size={16} />
            </Link>
          </div>
          <HowItWorksSteps />
        </section>
        <BotFeatures />
        <RoleShowcase workspaceHref={workspaceHref} />
        <section
          className={`${styles.container} ${styles.section} ${styles.comparison}`}
          aria-labelledby="compare-title"
        >
          <div className={styles.comparisonHeading}>
            <p>The difference</p>
            <h2 id="compare-title">How it compares</h2>
          </div>
          <CompareToggle comparisons={comparisons} />
          <Link href="/ai-agent-vs-chatbot" className={styles.comparisonLink}>
            AI agent vs chatbot, in depth{" "}
            <ArrowRightIcon size={14} aria-hidden />
          </Link>
        </section>
        <section
          id="pricing"
          className={`${styles.container} ${styles.section} ${styles.pricing}`}
          aria-labelledby="pricing-title"
        >
          <div className={styles.centerHeading}>
            <h2 id="pricing-title">Pricing</h2>
          </div>
          <div className={styles.plans}>
            {isAuthenticated ? <AccountPricing /> : <LandingPricing />}
          </div>
          <p className={styles.pricingNote}>
            The first 50 new Pro subscribers can use code{" "}
            <strong>FOUNDING50</strong> to pay $8/month instead of $20 for as
            long as they stay on Pro.{" "}
            <Link href={appHref("/usage")} prefetch={false}>
              View your usage <ArrowUpRightIcon size={13} className="inline" />
            </Link>
          </p>
        </section>
        <section
          id="access"
          className={`${styles.container} ${styles.section} ${styles.split}`}
          aria-labelledby="access-title"
        >
          <div className={styles.splitCopy}>
            <h2 id="access-title">Check in from anywhere</h2>
            <p>
              Krafty runs in your browser. Start a task on your laptop and see
              how it went from your phone.
            </p>
          </div>
          <div className={styles.accessCards}>
            <Link
              className={styles.accessCard}
              href={workspaceHref}
              prefetch={false}
            >
              <GlobeIcon />
              <span>
                Open the app<small>Desktop and mobile browsers</small>
              </span>
              <ArrowUpRightIcon />
            </Link>
            <Link
              className={styles.accessCard}
              href={startHref}
              prefetch={false}
            >
              <MonitorIcon />
              <span>
                {isAuthenticated ? "Go to your Bots" : "Create your first Bot"}
                <small>Free to start</small>
              </span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </section>
        <section
          className={`${styles.container} ${styles.section} ${styles.guides}`}
          aria-labelledby="explore-title"
        >
          <h2 id="explore-title">Set it up your way</h2>
          <p>
            Give each Bot a name, a job, and instructions in plain English. Tell
            it what to remember so you don’t have to repeat yourself.
          </p>
          <Link
            href={workspaceHref}
            prefetch={false}
            className={styles.secondaryButton}
          >
            Open your workspace <ArrowRightIcon size={16} />
          </Link>
        </section>
        <section
          id="next"
          className={`${styles.container} ${styles.section} ${styles.split}`}
          aria-labelledby="next-title"
        >
          <div className={styles.splitCopy}>
            <h2 id="next-title">What should we build next?</h2>
            <p>
              Pick the one you’d use most. Voting is anonymous, and you can
              change your vote any time.
            </p>
          </div>
          <Suspense fallback={<FeatureVote initialVotes={null} />}>
            <FeatureVoteResults />
          </Suspense>
        </section>
        <section
          id="faqs"
          className={`${styles.container} ${styles.section} ${styles.split}`}
          aria-labelledby="faq-title"
        >
          <h2 id="faq-title">FAQs</h2>
          <BotFaq />
        </section>
        <section
          className={`${styles.container} ${styles.final}`}
          aria-labelledby="get-started-title"
        >
          <h2 id="get-started-title">Got something you keep putting off?</h2>
          <p>Hand it to Krafty. It’s free to start.</p>
          <div className={styles.actions}>
            <AppChoice href={startHref} className={styles.button}>
              {isAuthenticated ? "Open your workspace" : "Try Krafty free"}
            </AppChoice>
            <a href="#pricing" className={styles.secondaryButton}>
              See pricing
            </a>
          </div>
          <BotMark
            className={styles.giantMark}
            color="#efe7dc"
            sequence="footer"
            dimensional
          />
        </section>
      </main>
      <footer className={styles.footer}>
        <div className={styles.footerGrid}>
          <div className={styles.footerIntro}>
            <Link href="/" className={styles.footerBrand}>
              Krafty
            </Link>
            <span>© {new Date().getFullYear()} Krafty</span>
          </div>
          <div className={styles.footerColumn}>
            <p className={styles.footerHeading}>Product</p>
            <Link href={workspaceHref} prefetch={false}>
              Workspace
            </Link>
            <a href="#features">Features</a>
            <Link href="/how-it-works">How it works</Link>
            <Link href={pulsePath}>{pulseName}</Link>
            <Link href="/use-cases">Use cases</Link>
            <Link href="/download">Get the app</Link>
            <a href="#pricing">Pricing</a>
            <a href="#faqs">FAQs</a>
          </div>
          <div className={styles.footerColumn}>
            <p className={styles.footerHeading}>Guides</p>
            {guidePages.map((page) => (
              <Link key={page.path} href={page.path}>
                {page.h1}
              </Link>
            ))}
          </div>
          <div className={styles.footerColumn}>
            <p className={styles.footerHeading}>Use cases</p>
            {useCases.map((useCase) => (
              <Link key={useCase.id} href={`/use-cases/${useCase.id}`}>
                {useCase.name}
              </Link>
            ))}
          </div>
          <div className={styles.footerColumn}>
            <p className={styles.footerHeading}>Your account</p>
            <Link href={workspaceHref} prefetch={false}>
              Open app
            </Link>
            <Link href={plansHref} prefetch={false}>
              Plans
            </Link>
            <Link href={appHref("/usage")} prefetch={false}>
              Usage
            </Link>
            {!isAuthenticated && (
              <Link href={startHref} prefetch={false}>
                Create account
              </Link>
            )}
          </div>
        </div>
        <div className={styles.footerBottom}>
          <span>
            AI that does the work. Built independently by Drew Sepeczi.
          </span>
          <div className="flex flex-wrap gap-4">
            <Link href="/about">About</Link>
            <Link href="/support">Support</Link>
            <Link href="/privacy">Privacy policy</Link>
            <Link href="/terms">Terms of service</Link>
            <a href="#top">Back to top ↑</a>
          </div>
        </div>
        <HalftoneWordmark appearance="dark" className={styles.footerWordmark} />
      </footer>
    </div>
  )
}
