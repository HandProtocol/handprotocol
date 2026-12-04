import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'
import { lazy, Suspense } from 'react'
import ErrorBoundary from './components/ErrorBoundary'
import ResumePage from './ResumePage'

// The homepage is the Infinite Flow: a cinematic booking page (src/flow/).
// The portfolio it replaced lives on at /portfolio.
const FlowPage = lazy(() => import('./flow/FlowPage'))
const Portfolio = lazy(() => import('./Portfolio'))
// Development only: the timeline director. Not in the production bundle.
const FlowPlayground = import.meta.env.DEV ? lazy(() => import('./flow/playground/Playground')) : null

const KoHLabsExact = lazy(() => import('./KoHLabsExact'))
const KoHLabsOperations = lazy(() => import('./KoHLabsOperations'))
const LiveStreams = lazy(() => import('./LiveStreams'))

function App() {
  return (
    <ErrorBoundary>
      <Router>
        <Routes>
          <Route
            path="/"
            element={
              <Suspense fallback={null}>
                <FlowPage />
              </Suspense>
            }
          />
          <Route
            path="/portfolio"
            element={
              <Suspense fallback={null}>
                <Portfolio />
              </Suspense>
            }
          />
          {FlowPlayground && (
            <Route
              path="/playground"
              element={
                <Suspense fallback={null}>
                  <FlowPlayground />
                </Suspense>
              }
            />
          )}
          <Route
            path="/resume"
            element={<ResumePage />}
          />
          <Route
            path="/labs"
            element={
              <Suspense fallback={null}>
                <KoHLabsExact />
              </Suspense>
            }
          />
          <Route
            path="/operations"
            element={
              <Suspense fallback={null}>
                <KoHLabsOperations />
              </Suspense>
            }
          />
          <Route
            path="/live"
            element={
              <Suspense fallback={null}>
                <LiveStreams />
              </Suspense>
            }
          />
          <Route
            path="*"
            element={
              <Suspense fallback={null}>
                <Portfolio />
              </Suspense>
            }
          />
        </Routes>
      </Router>
    </ErrorBoundary>
  )
}

export default App
