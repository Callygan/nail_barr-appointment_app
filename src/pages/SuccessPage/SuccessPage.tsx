import type { AvailableSlot } from '../../types'
import { greenBtnCls } from '../../components/ui/buttons'
import { AddToCalendar } from '../../components/ui/AddToCalendar'
import { SALON_ADDRESS, SALON_MAP_URL } from '../../utils/calendarExport'
import { useEffect } from 'react'

interface Props {
  onBack: () => void
  bookingNumber: number
  slot: AvailableSlot | null
  serviceName?: string
  servicePrice?: number
  extras?: { name: string; price?: number }[]
}

export function SuccessPage({ onBack, bookingNumber, slot, serviceName, servicePrice, extras = [] }: Props) {
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  const dateLabel = slot ? new Date(slot.date + 'T00:00:00').toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : null
  const timeLabel = slot ? slot.start_time.slice(0, 5) : null
  const hasExtras = extras.length > 0
  const totalPrice = (servicePrice ?? 0) + extras.reduce((sum, e) => sum + (e.price ?? 0), 0)
  const hasAnyPrice = servicePrice != null || extras.some((e) => e.price != null)
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="text-center glass-heavy rounded-3xl px-8 py-12 max-w-sm w-full">
        <div className="w-20 h-20 rounded-full bg-[#34c759]/15 border border-[#34c759]/30 flex items-center justify-center mx-auto mb-6">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#34c759" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>
        <h1 className="text-2xl font-semibold text-[#1d1d1f] mb-2 tracking-tight">Rezervare confirmată!</h1>
        <p className="text-[#6e6e73] leading-relaxed mb-3 text-sm">Programarea ta a fost înregistrată cu succes.<br />Ne vedem curând!</p>

        {bookingNumber > 0 && (
          <div className="bg-white/50 border border-white/60 rounded-2xl px-5 py-4 mb-6 text-center">
            <p className="text-xs font-semibold text-[#6e6e73] uppercase tracking-wide mb-1">Număr programare</p>
            <p className="text-2xl font-bold text-[#1d1d1f] tracking-tight mb-2">#{bookingNumber}</p>
            {dateLabel && timeLabel && (
              <p className="text-sm font-medium text-[#1d1d1f] mb-2">{dateLabel} &middot; ora {timeLabel}</p>
            )}
            <p className="text-xs text-[#6e6e73] leading-relaxed">Reține acest număr — îl vei folosi dacă dorești să anulezi sau să verifici detaliile rezervării tale.</p>
          </div>
        )}

        {slot && (
          <div className="mb-6">
            <AddToCalendar
              event={{
                title: 'Nail bar - Programare',
                date: slot.date,
                startTime: slot.start_time.slice(0, 5),
                endTime: slot.end_time.slice(0, 5),
                location: SALON_ADDRESS,
                description: [
                  bookingNumber > 0 ? `Număr programare: #${bookingNumber}` : null,
                  timeLabel ? `Ora: ${timeLabel}` : null,
                  serviceName ? `Serviciu: ${serviceName}` : null,
                  hasExtras ? `Extra: ${extras.map((e) => e.name).join(', ')}` : null,
                  hasAnyPrice
                    ? `Total estimativ: ${totalPrice} RON (poate diferi în funcție de serviciile efectiv realizate)`
                    : null,
                  `Adresă: ${SALON_ADDRESS}`,
                  `Locație: ${SALON_MAP_URL}`,
                ].filter((l) => l !== null).join('\n'),
              }}
              icsFilename={`programare-${bookingNumber || ''}.ics`}
            />
          </div>
        )}

        <button
          onClick={onBack}
          className={`${greenBtnCls} w-full px-8 py-3`}
        >
          Fă o altă programare
        </button>
      </div>
    </div>
  )
}
