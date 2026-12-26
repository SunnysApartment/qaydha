/** WhatsApp chat link from a stored phone number (digits only, "00" prefix dropped); null when unusable. */
export function whatsappLink(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^00/, '')
  // A leading 0 is a local number (no country code) — wa.me can't open it.
  return digits.length >= 8 && !digits.startsWith('0') ? `https://wa.me/${digits}` : null
}
