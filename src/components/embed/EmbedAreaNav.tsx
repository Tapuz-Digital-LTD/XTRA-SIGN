import Link from 'next/link'

/** The two things XTRA Sign shows in the CRM's menu, and which one this is. */
const AREAS = [
  { key: 'ops', label: 'טפסי תפעול', href: '/embed/ops' },
  { key: 'contracts', label: 'הסכמי ספקים', href: '/embed/contracts' },
] as const

export function EmbedAreaNav({ current }: { current: (typeof AREAS)[number]['key'] }) {
  return (
    <nav className="mb-4 flex gap-1 border-b border-line" aria-label="XTRA Sign">
      {AREAS.map((a) => (
        <Link key={a.key} href={a.href} aria-current={current === a.key ? 'page' : undefined} className={`inline-flex min-h-11 items-center border-b-2 px-3 text-base transition ${current === a.key ? 'border-brand font-bold text-fg' : 'border-transparent text-muted hover:text-fg'}`}>
          {a.label}
        </Link>
      ))}
    </nav>
  )
}
