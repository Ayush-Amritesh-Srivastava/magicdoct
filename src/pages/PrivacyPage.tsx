import { Clock, Database, FileText, Lock, Server, ShieldCheck, Trash2, UserX } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

function Item({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-light text-primary">
        {icon}
      </span>
      <div>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <div className="mt-1 text-sm text-muted-foreground">{children}</div>
      </div>
    </div>
  )
}

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight">Privacy &amp; data retention</h1>
      <p className="mt-3 text-muted-foreground">
        This page explains, in plain language, what MagicDoct saves, why, and how long it lasts.
      </p>

      <div className="mt-8 space-y-4">
        <Item icon={<Database className="size-4" />} title="What is saved">
          When you run an assessment, MagicDoct stores: your account email (in the auth system), the messages you and the
          assistant exchange, a structured summary of the symptom information gathered, and any report generated. Nothing
          else about you is collected.
        </Item>

        <Item icon={<Clock className="size-4" />} title="Why it is saved">
          The conversation and structured summary are saved so the assessment can continue seamlessly — including across
          a page refresh or after you close and reopen the browser — and so a report can be generated from the same
          information.
        </Item>

        <Item icon={<ShieldCheck className="size-4" />} title="Retention window">
          Every assessment has a fixed maximum lifetime. For an assessment tied to a booked visit the window is{' '}
          <strong className="text-foreground">6 hours from the visit</strong>; for an unbooked assessment it is 24 hours
          from the moment it is created. The deadline is set once and is <em>never</em> extended — continuing the chat,
          refreshing the page, or signing back in does not reset it.
        </Item>

        <Item icon={<Lock className="size-4" />} title="Expired means inaccessible immediately">
          As soon as the retention deadline passes, the data becomes inaccessible — it does not wait for a cleanup job to
          run. The deadline is enforced by the database and the server, not by your device&apos;s clock.
        </Item>

        <Item icon={<Trash2 className="size-4" />} title="Automatic deletion">
          A scheduled cleanup permanently deletes expired conversations, their messages, any reports, and the stored PDF
          files. You can also delete an assessment yourself before it expires.
        </Item>

        <Item icon={<FileText className="size-4" />} title="Reports and PDFs">
          Reports are visible only to your signed-in account. Any PDF you download is generated for you and stored in
          private storage — there are no permanent public links.
        </Item>

        <Item icon={<Server className="size-4" />} title="Third-party AI processing">
          Your symptom messages are processed by a third-party AI provider to generate follow-up questions and reports.
          That processing is subject to the provider&apos;s own policies and configuration.
        </Item>

        <Item icon={<UserX className="size-4" />} title="Please avoid unnecessary details">
          You are in control of what you share. Please avoid including unnecessary personally identifying information
          in your descriptions.
        </Item>
      </div>

      <Alert variant="warning" className="mt-8">
        <AlertTitle>An honest limitation</AlertTitle>
        <AlertDescription>
          MagicDoct removes its own application records and stored report files after the retention window — for a
          booked assessment, 6 hours after the visit. It cannot guarantee immediate or complete removal from third-party
          provider logs, infrastructure backups, or systems outside MagicDoct&apos;s control — those have their own
          retention policies.
        </AlertDescription>
      </Alert>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="text-base">No system is perfect</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          MagicDoct does not claim complete privacy, perfect security, or guaranteed deletion from third-party backups.
          It is designed to minimize what is stored and to keep it for as short a time as possible.
        </CardContent>
      </Card>
    </div>
  )
}
