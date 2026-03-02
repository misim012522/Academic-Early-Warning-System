import { useState, useRef, useEffect } from 'react'
import { Bell, Settings, LogOut, HelpCircle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useNotifications } from '../context/NotificationsContext'
import NotificationsPopover from './NotificationsPopover'

export default function DashboardLayout({ title, subtitle, icon: Icon, variant = 'instructor', children, notificationCount: notificationCountProp = 0 }) {
  const navigate = useNavigate()
  const { user, logout } = useAuth()
  const notificationsApi = useNotifications()
  const notificationCount = notificationsApi ? notificationsApi.getUnreadCount(variant) : notificationCountProp
  const notifications = notificationsApi ? notificationsApi.getNotifications(variant) : []
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const notificationsRef = useRef(null)

  const isAdmin = variant === 'admin'
  const isAmuStaff = variant === 'amu-staff'
  const isInstructor = variant === 'instructor'
  const accentBg = isAdmin ? 'bg-gray-700' : isAmuStaff ? 'bg-teal-600' : 'bg-blue-600'
  const accentRing = isAdmin ? 'ring-gray-200' : isAmuStaff ? 'ring-teal-200' : 'ring-blue-200'
  const roleLabel = isAdmin ? 'Admin' : isAmuStaff ? 'AMU Staff' : 'Instructor'

  const basePath = variant === 'admin' ? '/admin' : variant === 'amu-staff' ? '/amu-staff' : '/instructor'

  useEffect(() => {
    if (!notificationsOpen) return
    const handleClickOutside = (e) => {
      if (notificationsRef.current && !notificationsRef.current.contains(e.target)) {
        setNotificationsOpen(false)
      }
    }
    document.addEventListener('click', handleClickOutside, true)
    return () => document.removeEventListener('click', handleClickOutside, true)
  }, [notificationsOpen])

  const handleLogout = () => {
    logout()
    navigate('/')
  }
  const handleNotificationsClick = (e) => {
    e.stopPropagation()
    setNotificationsOpen((open) => !open)
  }
  const handleSettings = () => navigate(`${basePath}/settings`)

  const textMuted = isInstructor ? 'text-slate-500' : 'text-gray-500'
  const textPrimary = isInstructor ? 'text-slate-900' : 'text-gray-900'
  const btnMuted = isInstructor ? 'text-slate-500 hover:text-slate-800 hover:bg-slate-100' : 'text-gray-500 hover:text-gray-800 hover:bg-gray-100'
  const btnActive = isInstructor ? 'bg-slate-100 text-slate-800' : 'bg-gray-100 text-gray-800'
  const divider = isInstructor ? 'bg-slate-200' : 'bg-gray-200'

  return (
    <div className="min-h-screen relative overflow-hidden">
      {/* Same background as login: soft blue gradient + orbs */}
      <div className="absolute inset-0 bg-gradient-to-br from-blue-200 via-indigo-200/95 to-blue-300/90" aria-hidden="true" />
      <div className="absolute top-1/4 -left-20 w-72 h-72 rounded-full bg-blue-400/45 blur-3xl" aria-hidden="true" />
      <div className="absolute bottom-1/4 -right-20 w-96 h-96 rounded-full bg-indigo-400/40 blur-3xl" aria-hidden="true" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[32rem] h-[32rem] rounded-full bg-blue-400/25 blur-3xl" aria-hidden="true" />
      <div className="absolute top-3/4 left-1/4 w-64 h-64 rounded-full bg-sky-400/35 blur-3xl" aria-hidden="true" />
      <header className={`relative z-30 sticky top-0 bg-white/90 backdrop-blur-sm border-b ${isInstructor ? 'border-slate-200' : 'border-gray-200'} shadow-sm`}>
        <div className="max-w-[1920px] mx-auto px-6 sm:px-8 py-4 flex items-center justify-between gap-4">
          {/* Brand / identity */}
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`flex-shrink-0 w-10 h-10 rounded-lg ${accentBg} flex items-center justify-center text-white shadow-sm ring-2 ${accentRing} ring-offset-2 ring-offset-white`}
              aria-hidden
            >
              {Icon ? <Icon className="w-5 h-5" /> : (
                <span className="text-sm font-bold">M</span>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className={`text-base font-bold ${textPrimary} tracking-tight truncate`}>{title}</h1>
                <span
                  className={`flex-shrink-0 px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wide ${
                    isAdmin ? 'bg-gray-200 text-gray-800' : isAmuStaff ? 'bg-teal-50 text-teal-700' : 'bg-blue-50 text-blue-700'
                  }`}
                >
                  {roleLabel}
                </span>
              </div>
              {subtitle && (
                <p className={`text-xs ${textMuted} truncate mt-0.5 leading-tight`}>{subtitle}</p>
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1 flex-shrink-0">
            <div className="relative" ref={notificationsRef}>
              <button
                type="button"
                onClick={handleNotificationsClick}
                title="Notifications"
                className={`relative p-2.5 rounded-lg ${btnMuted} transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${
                  notificationsOpen ? btnActive : ''
                }`}
                aria-label={`Notifications${notificationCount > 0 ? `, ${notificationCount} unread` : ''}`}
                aria-expanded={notificationsOpen}
                aria-haspopup="true"
              >
                <Bell className="w-4 h-4" />
                {notificationCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[16px] h-[16px] px-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white">
                    {notificationCount > 9 ? '9+' : notificationCount}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <div className="absolute top-full right-0 mt-2 z-50">
                  <NotificationsPopover
                    variant={variant}
                    notifications={notifications}
                    onMarkRead={(id) => notificationsApi?.markAsRead(variant, id)}
                    onMarkAllRead={() => notificationsApi?.markAllAsRead(variant)}
                  />
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleSettings}
              title="Settings"
              className={`p-2.5 rounded-lg ${btnMuted} transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2`}
              aria-label="Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => navigate('/help')}
              title="Help & FAQ"
              className={`p-2.5 rounded-lg ${btnMuted} transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2`}
              aria-label="Help"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
            <div className={`w-px h-6 ${divider} mx-0.5`} aria-hidden />
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 text-gray-600 text-sm font-medium hover:bg-gray-50 hover:border-gray-300 hover:text-gray-900 transition-all focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
              aria-label="Log out"
            >
              <LogOut className="w-4 h-4" />
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="relative z-10 min-h-[50vh]">
        <div className="max-w-[1920px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {children}
        </div>
      </main>
    </div>
  )
}
