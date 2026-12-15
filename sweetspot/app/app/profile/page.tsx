'use client'
import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { isAddress } from 'viem'
import { UserProfile } from '../../src/components/pages/UserProfile'

// The address is in the query (/profile/?address=0x...), so the page can be a static file.
function Profile() {
  const address = useSearchParams().get('address') ?? ''
  if (!isAddress(address)) return <p className="p-8">No such profile.</p>
  return <UserProfile address={address} />
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Profile />
    </Suspense>
  )
}
