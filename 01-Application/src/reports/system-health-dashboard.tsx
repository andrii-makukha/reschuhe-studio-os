'use client';

import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { useDashboardRead } from '@/day-summary/use-day-summary';
import { formatDate, formatNumber } from '@/localization/formatting';
import { useLocalization } from '@/localization/localization-provider';
import type { Locale } from '@/localization/messages';
import type { MailChannelHealth, MailHealth } from './mail-health-contract';
import type { BackupHealth } from './storage-health-contract';
import type { SystemHealthReport } from './system-health-contract';
import { healthText } from './system-health-text';
import './system-health.css';

type State = 'ok' | 'unknown' | 'attention';

function Moment({at, locale}: {at: number | null; locale: Locale}) {
  return at === null ? <span className="sh-absent">{healthText[locale].noRecord}</span> :
    <time dateTime={new Date(at).toISOString()}>{formatDate(at, locale, {dateStyle:'medium',timeStyle:'short'})}</time>;
}

function Stamp({label, at, locale}: {label: string; at: number | null; locale: Locale}) {
  return <div><dt>{label}</dt><dd><Moment at={at} locale={locale}/></dd></div>;
}

function Status({state, children}: {state: State; children: string}) {
  return <span className="sh-status" data-state={state}><i aria-hidden="true"/>{children}</span>;
}

function backupState(backup: BackupHealth): State {
  if (backup.state === 'verified') return 'ok';
  return backup.state === 'unknown' ? 'unknown' : 'attention';
}

function mailState(channel: MailChannelHealth): State {
  if (channel.failed || channel.uncertain || channel.waiting) return 'attention';
  return channel.lastAcceptedAt === null || channel.pending > 0 ? 'unknown' : 'ok';
}

function BackupCard({backup, locale}: {backup: BackupHealth; locale: Locale}) {
  const m = healthText[locale], state = backupState(backup);
  const label = {verified:m.verified, due:m.due, unknown:m.noProof, attention:m.backupProblem}[backup.state];
  const message = backup.issue ? m.backupIssues[backup.issue] : {
    verified:m.backupVerified, due:m.backupDue, unknown:m.backupMissingProof, attention:m.backupMissingProof,
  }[backup.state];
  return <section className="sh-card sh-backup" id="sh-backup" data-testid="health-backup" data-state={state}
    aria-labelledby="sh-backup-title" tabIndex={-1}>
    <header><h2 id="sh-backup-title">{m.backup}</h2><Status state={state}>{label}</Status></header>
    <dl className="sh-readings"><Stamp label={m.lastRestore} at={backup.lastVerifiedAt} locale={locale}/>
      {backup.detectedAt !== null && <Stamp label={m.detected} at={backup.detectedAt} locale={locale}/>}</dl>
    <p className="sh-note">{message}</p>
  </section>;
}

function MailCard({channel, locale}: {channel: MailChannelHealth; locale: Locale}) {
  const m = healthText[locale], state = mailState(channel);
  const label = state === 'attention' ? m.statuses.attention : channel.pending ? m.sending :
    state === 'unknown' ? m.mailNoProof : m.accepted;
  const metrics = [
    {label:m.rejected, value:channel.failed}, {label:m.toVerify, value:channel.uncertain},
    {label:m.readyWaiting, value:channel.waiting}, {label:m.pending, value:channel.pending},
  ].filter(item => item.value > 0);
  return <section className="sh-card sh-mail" data-testid={'health-mail-'+channel.channel} data-state={state}
    aria-labelledby={'sh-title-'+channel.channel} id={'sh-'+channel.channel} tabIndex={-1}>
    <p className="sh-eyebrow">{m.email} · {channel.channel}</p>
    <h2 id={'sh-title-'+channel.channel}>{m[channel.channel]}</h2>
    <Status state={state}>{label}</Status>
    {metrics.length > 0 && <dl className="sh-quantities">{metrics.map(item => <div key={item.label}>
      <dt>{item.label}</dt><dd>{formatNumber(item.value,locale)}</dd>
    </div>)}</dl>}
    <dl className="sh-readings">
      <Stamp label={m.customerAccepted} at={channel.lastAcceptedAt} locale={locale}/>
      <Stamp label={m.customerFailed} at={channel.lastFailureAt} locale={locale}/>
      {channel.lastCheckAcceptedAt !== null && <Stamp label={m.controlAccepted} at={channel.lastCheckAcceptedAt} locale={locale}/>}
      {channel.lastCheckFailureAt !== null && <Stamp label={m.controlFailed} at={channel.lastCheckFailureAt} locale={locale}/>}
    </dl>
  </section>;
}

function MailIssues({mail, locale}: {mail: MailHealth; locale: Locale}) {
  const m = healthText[locale];
  return <section id="sh-issues" className="sh-card sh-issues" aria-labelledby="sh-issues-title">
    <header><h2 id="sh-issues-title">{m.issueList}</h2><Link className="sh-link" href="/communication">{m.settings} ↗</Link></header>
    {mail.issueCount > 0 ? <>
      {mail.issueCount > mail.issues.length && <p className="sh-note">{m.more} · {mail.issues.length} / {mail.issueCount}</p>}
      <ol>{mail.issues.map(issue => <li key={issue.id} data-state={issue.state} data-testid="health-mail-issue">
        <div className="sh-issue-label"><strong>{m.kind[issue.kind]}</strong><span>{issue.channel} · {issue.orderNumber}</span></div>
        <div className="sh-issue-action"><strong>{{failed:m.rejected, uncertain:m.toVerify, waiting:m.readyWaiting}[issue.state]}</strong>
          <p>{m.actions[issue.state]}</p></div>
        <div className="sh-issue-source"><Moment at={issue.at} locale={locale}/>
          <Link className="sh-link" data-testid="health-issue-order" href={'/orders/'+issue.orderId+'?mail=history#order-mail'}
            aria-label={m.openOrder+' · '+issue.orderNumber}>{m.openOrder} ↗</Link></div>
      </li>)}</ol>
    </> : <p className="sh-note">{m.noOpen}</p>}
    <p className="sh-fine">{m.receiptLimit}</p>
  </section>;
}

function SummaryStrip({report, locale, pending, refresh}: {
  report: SystemHealthReport; locale: Locale; pending: boolean; refresh: () => void;
}) {
  const m = healthText[locale];
  const areas: {id: string; label: string; state: State}[] = [
    {id:'storage', label:m.storage, state:report.storage.state==='available' ? 'ok' : 'attention'},
    {id:'backup', label:m.backup, state:backupState(report.backup)},
    ...report.mail.channels.map(channel => ({
      id:channel.channel, label:m.email+' '+channel.channel, state:mailState(channel),
    })),
  ];
  const attention = areas.filter(area => area.state === 'attention').length;
  const unknown = areas.some(area => area.state === 'unknown');
  return <section className="sh-strip" data-testid="health-attention" aria-labelledby="sh-attention-title">
    <div className="sh-strip-head"><h2 id="sh-attention-title">{m.attention}</h2>
      <div className="sh-update"><span>{m.checked} · <Moment at={report.checkedAt} locale={locale}/></span>
        <button type="button" className="sh-refresh" disabled={pending} data-testid="health-refresh"
          onClick={refresh}><span aria-hidden="true">↻</span> {pending ? m.refreshing : m.refresh}</button></div></div>
    <div className="sh-strip-body">
      <div className="sh-tally"><b>{formatNumber(attention,locale)}</b><span>{m.areas}</span></div>
      <div className="sh-signals">{areas.map(area => <a key={area.id} href={'#sh-'+area.id} data-state={area.state}>
        <i aria-hidden="true"/><strong>{area.label}</strong><span>{m.statuses[area.state]}</span></a>)}</div>
    </div>
    {(unknown || !attention) && <p className="sh-legend-note">{unknown ? m.unknownHint : m.noIssues}</p>}
  </section>;
}

export function SystemHealthDashboard() {
  const {locale} = useLocalization(), m = healthText[locale];
  const {summary, pending, failed, refresh} = useDashboardRead<SystemHealthReport>('system-health',{action:'summary'});
  const storageState = summary?.storage.state === 'available' ? 'ok' : 'attention';
  return <div className="sh-board" data-testid="health-board">
    {summary ? <>
      <SummaryStrip report={summary} locale={locale} pending={pending} refresh={refresh}/>
      <div className="sh-grid">
        <section className="sh-card sh-storage" data-testid="health-storage" data-state={storageState} aria-labelledby="sh-storage-title" id="sh-storage" tabIndex={-1}>
          <header><h2 id="sh-storage-title">{m.storage}</h2>
            <Status state={storageState}>{storageState === 'ok' ? m.available : m.unavailable}</Status></header>
          <dl className="sh-readings"><Stamp label={m.storageCheck} at={summary.storage.checkedAt} locale={locale}/></dl>
          <p className="sh-note">{storageState === 'ok' ? m.storageRead : m.storageAction}</p>
        </section>
        <BackupCard backup={summary.backup} locale={locale}/>
        {summary.mail.channels.map(channel => <MailCard key={channel.channel} channel={channel} locale={locale}/>)}
      </div>
      <MailIssues mail={summary.mail} locale={locale}/>
    </> : failed ? <div className="day-wait" role="alert">{m.failed}{' '}
      <button type="button" className="button button-secondary" data-testid="health-refresh" onClick={refresh}>{m.refresh}</button></div> :
      <p className="day-wait" role="status">{m.loading}</p>}
  </div>;
}
