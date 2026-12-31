import { Loader2, ArrowLeft } from 'lucide-react';
import { useRoomController } from './hooks/useRoomController';
import { LandingView } from './components/LandingView';
import { LobbyView } from './components/LobbyView';
import { GameView } from './components/GameView';

export function App() {
  const ctrl = useRoomController();

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      {ctrl.roomState && ctrl.connectionState === 'reconnecting' && (
        <div role="status" className="fixed top-14 left-1/2 -translate-x-1/2 z-50 rounded-full apple-pill px-3 py-1 text-xs text-amber-300">
          Reconnecting…
        </div>
      )}
      {ctrl.toasts.length > 0 && (
        <div className="pointer-events-none fixed bottom-16 lg:bottom-5 left-1/2 -translate-x-1/2 z-[60] flex flex-col items-center gap-1.5 w-full max-w-xs px-4">
          {ctrl.toasts.map((t) => (
            <div
              key={t.id}
              className={`px-3.5 py-2 rounded-full text-[12px] font-semibold shadow-lg border backdrop-blur-xl animate-toast-in text-center ${
                t.tone === 'danger'
                  ? 'bg-rose-600/95 text-white border-rose-500'
                  : t.tone === 'warn'
                  ? 'bg-amber-500/95 text-white border-amber-400'
                  : 'bg-[#1d1d1f]/90 text-white border-white/10'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}

      {!ctrl.roomState && ctrl.waitingForHost ? (
        <div className="studio-canvas h-dvh w-full flex items-center justify-center p-4">
          <div className="apple-glass rounded-[28px] p-7 max-w-xs w-full text-center space-y-4">
            <Loader2 className="w-7 h-7 text-white/60 animate-spin mx-auto" />
            <div>
              <h2 className="font-display font-bold text-[17px] text-white">Joining…</h2>
              <p className="text-[12px] text-white/50 mt-1">
                {ctrl.joinTimedOut
                  ? 'Host not found yet. Keep the invite link open.'
                  : 'Connecting to the room.'}
              </p>
            </div>
            <button
              type="button"
              onClick={ctrl.leaveRoom}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/[0.09] hover:bg-white/[0.16] text-[12px] font-semibold text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          </div>
        </div>
      ) : !ctrl.roomState ? (
        <LandingView
          profile={ctrl.profile}
          pendingRoomCode={ctrl.pendingRoomCode}
          onUpdateProfile={ctrl.updateProfile}
          onCreateRoom={(cfg, prof) => void ctrl.createRoom(cfg, prof)}
          onJoinRoom={ctrl.joinRoomByCode}
        />
      ) : ctrl.roomState.phase === 'lobby' ? (
        <LobbyView
          roomState={ctrl.roomState}
          myClientId={ctrl.myClientId}
          isHost={ctrl.isHost}
          isSpectator={ctrl.isSpectator}
          connectionState={ctrl.connectionState}
          onClaimSeat={ctrl.claimSeat}
          onBecomeSpectator={ctrl.becomeSpectator}
          onUpdateConfig={ctrl.updateRoomConfig}
          onStartMatch={ctrl.startMatch}
          onLeave={ctrl.leaveRoom}
        />
      ) : (
        <GameView
          roomState={ctrl.roomState}
          myClientId={ctrl.myClientId}
          isHost={ctrl.isHost}
          isSpectator={ctrl.isSpectator}
          reactions={ctrl.reactions}
          clockOffsetMs={ctrl.clockOffsetMs}
          muted={ctrl.muted}
          onToggleMute={ctrl.toggleMute}
          onRollDice={ctrl.rollDice}
          onMoveToken={ctrl.moveToken}
          onKickPlayer={ctrl.kickPlayer}
          onRematch={ctrl.rematch}
          onLeave={ctrl.leaveRoom}
          onSendReaction={ctrl.sendReaction}
          onSendChat={ctrl.sendChat}
        />
      )}
    </div>
  );
}

export default App;
