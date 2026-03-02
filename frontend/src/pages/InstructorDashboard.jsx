import { useState, useEffect, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  BookOpen,
  Bell,
  Users,
  ClipboardList,
  Users as UsersIcon,
  AlertTriangle,
  ChevronRight,
  Plus,
  Search,
  GraduationCap,
} from 'lucide-react'
import DashboardLayout from '../components/DashboardLayout'
import TutorialModal from '../components/TutorialModal'
import InstructorRiskAlerts from '../components/instructor/InstructorRiskAlerts'
import {
  hasSeenTutorial,
  setTutorialSeen,
  getPlayTutorialEveryLogin,
  wasTutorialDismissedThisSession,
  setTutorialDismissedThisSession,
} from '../lib/tutorialPrefs'
import InstructorStudentList from '../components/instructor/InstructorStudentList'
import InstructorInterventions from '../components/instructor/InstructorInterventions'
import { useAuth } from '../context/AuthContext'
import { listClasses, createClass } from '../api'

const TABS = [
  { id: 'classes', label: 'My Classes', icon: BookOpen },
  { id: 'alerts', label: 'Risk Alerts', icon: Bell },
  { id: 'students', label: 'Student List', icon: Users },
  { id: 'interventions', label: 'Interventions', icon: ClipboardList },
]

const colorClasses = {
  gray: 'bg-gray-100 text-gray-700',
  amber: 'bg-amber-100 text-amber-800',
}

function CourseCard({ course, onViewDetails, variant = 'card' }) {
  const atRisk = course.at_risk_count ?? 0
  const isList = variant === 'list'
  return (
    <div
      className={
        isList
          ? 'group flex items-center justify-between gap-4 px-6 py-4 hover:bg-slate-50/80 transition-colors rounded-lg'
          : 'group bg-white rounded-xl border border-slate-200/80 shadow-sm hover:shadow-md hover:border-blue-200/80 transition-all duration-200 overflow-hidden border-l-4 border-l-blue-500 hover:-translate-y-0.5'
      }
    >
      <div className={isList ? 'flex-1 min-w-0' : 'p-2.5'}>
        <div className={`flex items-center justify-between gap-4 ${isList ? 'flex-1' : ''}`}>
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600 flex-shrink-0 ring-1 ring-blue-100">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-slate-900 text-[15px] truncate leading-tight">
                {course.subject_code}: {course.subject_name}
              </h3>
              <div className="flex flex-wrap gap-2 mt-1.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-xs font-medium">
                  <UsersIcon className="w-3.5 h-3.5 text-slate-500" />
                  {course.student_count} student{course.student_count !== 1 ? 's' : ''}
                </span>
                {atRisk > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 text-xs font-semibold ring-1 ring-amber-100">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {atRisk} at risk
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onViewDetails(course)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 shadow-sm text-sm flex-shrink-0 transition-all hover:shadow-md active:scale-[0.98]"
          >
            View class
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  )
}

const ROLE_PATH = { instructor: '/instructor', admin: '/admin', 'amu-staff': '/amu-staff' }

export default function InstructorDashboard() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const [showTutorial, setShowTutorial] = useState(false)
  // Landing page is My Classes (overview page was removed)
  const [activeTab, setActiveTab] = useState('classes')
  const [classesList, setClassesList] = useState([])
  const [classesLoading, setClassesLoading] = useState(false)
  const [classesError, setClassesError] = useState('')
  const [showAddClassModal, setShowAddClassModal] = useState(false)
  const [addClassCode, setAddClassCode] = useState('')
  const [addClassName, setAddClassName] = useState('')
  const [addClassSubmitting, setAddClassSubmitting] = useState(false)
  const [addClassError, setAddClassError] = useState('')
  const [classSearch, setClassSearch] = useState('')

  useEffect(() => {
    if (!user) {
      navigate('/', { replace: true })
      return
    }
    if (user.role && user.role !== 'instructor') {
      navigate(ROLE_PATH[user.role] || '/instructor', { replace: true })
    }
  }, [user, navigate])

  const fetchClasses = useCallback(async () => {
    if (!user?.id) return
    setClassesLoading(true)
    setClassesError('')
    try {
      const data = await listClasses(user.id)
      setClassesList(Array.isArray(data) ? data : [])
    } catch (err) {
      setClassesError(err.message || 'Failed to load classes')
      setClassesList([])
    } finally {
      setClassesLoading(false)
    }
  }, [user?.id])

  useEffect(() => {
    if (activeTab === 'classes' && user?.id) {
      fetchClasses()
    }
  }, [activeTab, user?.id, fetchClasses])

  // Sync active tab from navigation state (e.g. deep link)
  useEffect(() => {
    const t = location.state?.tab
    if (t && ['classes', 'alerts', 'students', 'interventions'].includes(t)) setActiveTab(t)
  }, [location.state?.tab])

  useEffect(() => {
    if (!user?.id) return
    const fromSettings = location.state?.showTutorial
    const playEvery = getPlayTutorialEveryLogin(user.id)
    const dismissedThisSession = wasTutorialDismissedThisSession()
    const seen = hasSeenTutorial(user.id)
    if (fromSettings || (playEvery && !dismissedThisSession) || (!playEvery && !seen)) {
      setShowTutorial(true)
    }
  }, [user?.id, location.state?.showTutorial])

  const handleTutorialClose = () => {
    if (user?.id) {
      if (getPlayTutorialEveryLogin(user.id)) {
        setTutorialDismissedThisSession()
      } else {
        setTutorialSeen(user.id)
      }
    }
    setShowTutorial(false)
    if (location.state?.showTutorial) {
      navigate('/instructor', { replace: true, state: {} })
    }
  }

  const handleCreateClass = async (e) => {
    e.preventDefault()
    setAddClassError('')
    const code = addClassCode.trim()
    const name = addClassName.trim()
    if (!code || !name) {
      setAddClassError('Subject code and subject name are required.')
      return
    }
    setAddClassSubmitting(true)
    try {
      await createClass({ instructor_id: user.id, subject_code: code, subject_name: name })
      setAddClassCode('')
      setAddClassName('')
      setShowAddClassModal(false)
      fetchClasses()
    } catch (err) {
      setAddClassError(err.message || 'Failed to create class')
    } finally {
      setAddClassSubmitting(false)
    }
  }

  const totalStudents = classesList.reduce((sum, c) => sum + (c.student_count || 0), 0)
  const totalAtRisk = classesList.reduce((sum, c) => sum + (c.at_risk_count || 0), 0)
  const searchLower = classSearch.trim().toLowerCase()
  const filteredClasses = searchLower
    ? classesList.filter(
        (c) =>
          (c.subject_code || '').toLowerCase().includes(searchLower) ||
          (c.subject_name || '').toLowerCase().includes(searchLower)
      )
    : classesList

  return (
    <DashboardLayout
      title="Instructor Dashboard"
      subtitle={user ? [user.name, user.department].filter(Boolean).join(' - ') || 'Instructor' : 'Instructor'}
    >
      {showTutorial && <TutorialModal variant="instructor" onClose={handleTutorialClose} />}

      {/* Tab navigation in container */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-2 mb-6">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Dashboard sections">
          {TABS.map((tab) => {
            const TabIcon = tab.icon
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors border ${
                  isActive
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                <TabIcon className="w-4 h-4 flex-shrink-0" />
                {tab.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-6">
        {activeTab === 'classes' && (
          <>
            {/* One container for title, stats, search, and class list */}
            <div className="rounded-2xl border border-slate-200/80 bg-white shadow-md shadow-slate-200/50 overflow-hidden">
              {/* Header strip */}
              <div className="px-6 py-5 border-b border-slate-100 bg-gradient-to-r from-slate-50/80 to-white">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900 tracking-tight">My Classes</h2>
                    <p className="text-sm text-slate-500 mt-0.5">Manage your courses and view at-risk students</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddClassModal(true)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 shadow-md shadow-blue-600/25 transition-all hover:shadow-lg hover:shadow-blue-600/30 active:scale-[0.98]"
                  >
                    <Plus className="w-4 h-4" />
                    Add Class
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-6">
                {classesLoading && (
                  <div className="flex flex-col items-center justify-center gap-3 py-16">
                    <div className="w-10 h-10 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                    <span className="text-sm font-medium text-slate-500">Loading classes…</span>
                  </div>
                )}
                {classesError && (
                  <div className="rounded-xl bg-red-50 border border-red-200/80 px-4 py-3.5 text-sm text-red-700 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                    {classesError}
                  </div>
                )}

                {/* Overview stats */}
                {!classesLoading && !classesError && classesList.length > 0 && (
                  <section className="space-y-3" aria-label="Overview">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Overview</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className={`rounded-xl p-5 flex items-center gap-4 transition-colors ${colorClasses.gray}`}>
                        <div className="w-12 h-12 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600 ring-1 ring-blue-100">
                          <BookOpen className="w-6 h-6" />
                        </div>
                        <div>
                          <p className="text-2xl font-bold text-slate-900 tabular-nums">{classesList.length}</p>
                          <p className="text-sm font-medium text-slate-600">Total Classes</p>
                        </div>
                      </div>
                      <div className={`rounded-xl p-5 flex items-center gap-4 transition-colors ${colorClasses.gray}`}>
                        <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600 ring-1 ring-slate-200/80">
                          <UsersIcon className="w-6 h-6" />
                        </div>
                        <div>
                          <p className="text-2xl font-bold text-slate-900 tabular-nums">{totalStudents}</p>
                          <p className="text-sm font-medium text-slate-600">Total Students</p>
                        </div>
                      </div>
                      <div className={`rounded-xl p-5 flex items-center gap-4 transition-colors ${totalAtRisk > 0 ? colorClasses.amber : colorClasses.gray}`}>
                        <div className={`w-12 h-12 rounded-xl flex items-center justify-center ring-1 ${totalAtRisk > 0 ? 'bg-amber-50 text-amber-600 ring-amber-100' : 'bg-slate-100 text-slate-600 ring-slate-200/80'}`}>
                          <AlertTriangle className="w-6 h-6" />
                        </div>
                        <div>
                          <p className="text-2xl font-bold text-slate-900 tabular-nums">{totalAtRisk}</p>
                          <p className="text-sm font-medium text-slate-600">At-Risk Students</p>
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                {/* Search and class list section */}
                {!classesLoading && !classesError && classesList.length > 0 && (
                  <section className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Your classes</h3>
                      <label className="sr-only" htmlFor="class-search">Search classes</label>
                      <div className="relative w-full sm:max-w-xs">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                        <input
                          id="class-search"
                          type="text"
                          value={classSearch}
                          onChange={(e) => setClassSearch(e.target.value)}
                          placeholder="Search by code or name..."
                          className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50/80 text-sm text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white outline-none transition-colors"
                        />
                      </div>
                    </div>
                  </section>
                )}

                {/* Class list */}
                {!classesLoading && !classesError && filteredClasses.length > 0 && (
                  <ul className="divide-y divide-slate-100 -mx-6 rounded-lg overflow-hidden" aria-label="Class list">
                    {filteredClasses.map((course) => (
                      <li key={course.id}>
                        <CourseCard
                          variant="list"
                          course={course}
                          onViewDetails={(c) => navigate(`/instructor/class/${c.id}`)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {!classesLoading && !classesError && classesList.length > 0 && filteredClasses.length === 0 && (
                  <div className="py-12 px-6 text-center rounded-xl bg-slate-50/60 border border-slate-100">
                    <div className="w-12 h-12 rounded-full bg-slate-200/80 flex items-center justify-center text-slate-400 mx-auto mb-3">
                      <Search className="w-6 h-6" />
                    </div>
                    <p className="text-sm font-semibold text-slate-700">No classes match your search</p>
                    <p className="text-xs text-slate-500 mt-1">Try a different code or name.</p>
                    <button
                      type="button"
                      onClick={() => setClassSearch('')}
                      className="mt-4 px-4 py-2 rounded-xl text-sm font-semibold text-blue-600 hover:bg-blue-50 border border-blue-200/60 transition-colors"
                    >
                      Clear search
                    </button>
                  </div>
                )}
                {!classesLoading && !classesError && classesList.length === 0 && (
                  <div className="py-14 px-6 text-center rounded-xl bg-gradient-to-b from-slate-50/80 to-white border-2 border-dashed border-slate-200">
                    <div className="w-16 h-16 rounded-2xl bg-blue-50 flex items-center justify-center text-blue-600 mx-auto mb-4 ring-2 ring-blue-100">
                      <GraduationCap className="w-8 h-8" />
                    </div>
                    <h3 className="text-lg font-bold text-slate-800">No classes yet</h3>
                    <p className="text-sm text-slate-500 mt-1.5 max-w-sm mx-auto leading-relaxed">
                      Create your first class to start managing students and tracking at-risk alerts.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowAddClassModal(true)}
                      className="mt-6 inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 shadow-md shadow-blue-600/25 transition-all hover:shadow-lg active:scale-[0.98]"
                    >
                      <Plus className="w-4 h-4" />
                      Add your first class
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Add Class Modal */}
            {showAddClassModal && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onClick={() => !addClassSubmitting && setShowAddClassModal(false)}>
                <div className="bg-white rounded-xl shadow-2xl border border-slate-200/80 max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
                  <h3 className="text-lg font-bold text-slate-900 mb-4">Add Class</h3>
                  <form onSubmit={handleCreateClass} className="space-y-4">
                    {addClassError && (
                      <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2.5 text-xs text-red-700">{addClassError}</div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Subject Code</label>
                      <input
                        type="text"
                        value={addClassCode}
                        onChange={(e) => setAddClassCode(e.target.value)}
                        placeholder="e.g. CS 201"
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Subject Name</label>
                      <input
                        type="text"
                        value={addClassName}
                        onChange={(e) => setAddClassName(e.target.value)}
                        placeholder="e.g. Data Structures & Algorithms"
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                      />
                    </div>
                    <div className="flex gap-2 justify-end pt-2">
                      <button type="button" onClick={() => setShowAddClassModal(false)} disabled={addClassSubmitting} className="px-4 py-2 rounded-lg text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50">Cancel</button>
                      <button type="submit" disabled={addClassSubmitting} className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50">{addClassSubmitting ? 'Creating…' : 'Add Class'}</button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </>
        )}

        {activeTab === 'alerts' && <InstructorRiskAlerts />}
        {activeTab === 'students' && <InstructorStudentList />}
        {activeTab === 'interventions' && <InstructorInterventions />}
      </div>
    </DashboardLayout>
  )
}
