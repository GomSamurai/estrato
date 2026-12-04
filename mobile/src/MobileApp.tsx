import React, { useEffect, useRef, useState } from 'react';
import { soundEngine } from '../../src/engine/audio';
import { clampCameraAnchorY, DEFAULT_MOBILE_CAMERA_ANCHOR_Y } from '../../src/engine/renderer';
import { generateRandomSeedCode, getDailySeedCode } from '../../src/engine/rng';
import {
  applyRunResultToArchive,
  canAffordBodyReconstruction,
  loadArchive,
  loadVisualSettings,
  markCinematicSeen,
  payBodyReconstruction,
  recordBuiltElevator,
  saveArchive,
  saveVisualSettings,
  selectOperatorChassis,
} from '../../src/storage/archive';
import { ArchiveSave, ChassisId, GameMode, MultiplayerSubMode, RunSummary, TrialId, VisualSettings } from '../../src/types/game';
import { loadHapticsEnabled, saveHapticsEnabled } from './haptics';
import { MobileControlsSheet } from './components/MobileControlsSheet';
import { MobileGameCanvas } from './components/MobileGameCanvas';
import { MobileHub, MobileHubTab } from './components/MobileHub';
import { MobileSplash } from './components/MobileSplash';
import { MobileTitle } from './components/MobileTitle';
import { CinematicIntro } from '../../src/components/CinematicIntro';
import { MultiplayerArena } from '../../src/components/MultiplayerArena';

type MobileScreen = 'SPLASH' | 'INTRO' | 'TITLE' | 'PLAYING' | 'HUB' | 'DUEL';

function readMobileRoomInvite(): { room?: string; subMode?: MultiplayerSubMode } {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const r = params.get('room')?.trim();
  const mp = params.get('mp')?.trim() as MultiplayerSubMode | undefined;
  return {
    room: r || undefined,
    subMode: mp === 'COOP' || mp === 'VERSUS_SURVIVAL' || mp === 'VERSUS_TIMED' ? mp : undefined,
  };
}

export const MobileApp: React.FC = () => {
  const initialInvite = readMobileRoomInvite();
  const [visualSettings, setVisualSettings] = useState<VisualSettings>(() => {
    const loaded = loadVisualSettings();
    return {
      ...loaded,
      cameraAnchorY: clampCameraAnchorY(loaded.cameraAnchorY, DEFAULT_MOBILE_CAMERA_ANCHOR_Y),
    };
  });
  const [screen, setScreen] = useState<MobileScreen>(() =>
    initialInvite.room ? 'DUEL' : visualSettings.skipIntro ? 'TITLE' : 'INTRO'
  );
  const [inviteRoomCode] = useState<string | undefined>(initialInvite.room);
  const [inviteSubMode] = useState<MultiplayerSubMode | undefined>(initialInvite.subMode);
  const [hubInitialTab, setHubInitialTab] = useState<MobileHubTab>('SHOP');
  const [mode, setMode] = useState<GameMode>('CAMPAIGN');
  const [seed, setSeed] = useState<string>(() => generateRandomSeedCode());
  const [seedLocked, setSeedLocked] = useState(false);
  const [isDaily, setIsDaily] = useState(false);
  const [ascension, setAscension] = useState(1);
  const [startDepth, setStartDepth] = useState(0);
  const [reconstructedFromElevator, setReconstructedFromElevator] = useState(false);
  const [trialId, setTrialId] = useState<TrialId>('GRAVEL_AVALANCHE');
  const [runCounter, setRunCounter] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [archive, setArchive] = useState<ArchiveSave>(() => loadArchive());
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() => loadHapticsEnabled());
  const [tutorialEnabled, setTutorialEnabled] = useState<boolean>(() => !loadArchive().tutorialCompleted);
  const [showControlsSheet, setShowControlsSheet] = useState(false);

  const canvasBackHandlerRef = useRef<(() => boolean) | null>(null);

  useEffect(() => {
    soundEngine.setMusicVolume(visualSettings.musicVolume ?? 0.85);
    soundEngine.setSfxVolume(visualSettings.sfxVolume ?? 1.0);
  }, [visualSettings.musicVolume, visualSettings.sfxVolume]);

  useEffect(() => {
    if (screen !== 'TITLE' && screen !== 'HUB' && screen !== 'INTRO') return;
    const timer = window.setInterval(() => {
      soundEngine.tickMenuMusic();
    }, 35);
    return () => window.clearInterval(timer);
  }, [screen]);

  useEffect(() => {
    window.__estratoAndroidBack = () => {
      const win = window as unknown as { __estratoCloseGuide?: () => boolean };
      if (win.__estratoCloseGuide?.()) {
        return 'HANDLED';
      }
      if (showControlsSheet) {
        setShowControlsSheet(false);
        return 'HANDLED';
      }
      if (screen === 'INTRO') {
        setScreen('TITLE');
        return 'HANDLED';
      }
      if (screen === 'PLAYING' && canvasBackHandlerRef.current) {
        if (canvasBackHandlerRef.current()) return 'HANDLED';
      }
      if (screen === 'HUB' || screen === 'DUEL') {
        setScreen('TITLE');
        return 'HANDLED';
      }
      if (screen === 'PLAYING') {
        setScreen('TITLE');
        return 'HANDLED';
      }
      return 'EXIT';
    };
    return () => {
      window.__estratoAndroidBack = undefined;
    };
  }, [screen, showControlsSheet]);

  const dailyInfo = getDailySeedCode();

  const updateVisualSettings = (next: VisualSettings) => {
    setVisualSettings(next);
    saveVisualSettings(next);
  };

  const toggleHaptics = (enabled: boolean) => {
    setHapticsEnabled(enabled);
    saveHapticsEnabled(enabled);
  };

  const toggleSound = () => {
    soundEngine.init();
    const next = !soundEnabled;
    setSoundEnabled(next);
    soundEngine.setEnabled(next);
  };

  const handleToggleDaily = () => {
    if (!isDaily) {
      setIsDaily(true);
      setSeed(dailyInfo.seed);
      setMode('ENDLESS');
    } else {
      setIsDaily(false);
      setSeedLocked(false);
      setSeed(generateRandomSeedCode());
    }
  };

  const resolveRunSeed = () => {
    if (isDaily || mode === 'SPRINT_500' || (seedLocked && seed.trim().length > 0)) return;
    setSeed(generateRandomSeedCode());
  };

  const launchCampaignAtDepth = (requestedDepth: number, latestArchive: ArchiveSave = archive) => {
    soundEngine.init();
    resolveRunSeed();
    if (requestedDepth > 0 && (latestArchive.unlockedElevators || []).includes(requestedDepth)) {
      const paid = payBodyReconstruction(latestArchive, requestedDepth);
      if (paid) {
        setArchive(paid);
        setStartDepth(requestedDepth);
        setReconstructedFromElevator(true);
        setRunCounter((c) => c + 1);
        setScreen('PLAYING');
        return;
      }
    }
    setStartDepth(0);
    setReconstructedFromElevator(false);
    setRunCounter((c) => c + 1);
    setScreen('PLAYING');
  };

  const handleStartGame = () => {
    soundEngine.init();
    if (mode === 'DUEL') {
      resolveRunSeed();
      setReconstructedFromElevator(false);
      setRunCounter((c) => c + 1);
      setScreen('DUEL');
      return;
    }
    if (mode === 'CAMPAIGN') {
      launchCampaignAtDepth(startDepth, archive);
      return;
    }
    resolveRunSeed();
    setReconstructedFromElevator(false);
    setRunCounter((c) => c + 1);
    setScreen('PLAYING');
  };

  const handleFinishRun = (summary: RunSummary, discoveredCodex: string[]): string[] => {
    const { updated, newUnlocks } = applyRunResultToArchive(
      archive,
      summary,
      discoveredCodex,
      isDaily,
      dailyInfo.dateStr
    );
    setArchive(updated);
    return newUnlocks;
  };

  const handleTutorialComplete = () => {
    setTutorialEnabled(false);
    setArchive((prev) => {
      if (prev.tutorialCompleted) return prev;
      const updated = { ...prev, tutorialCompleted: true };
      saveArchive(updated);
      return updated;
    });
  };

  return (
    <>
      {screen === 'SPLASH' && (
        <MobileSplash
          archive={archive}
          hapticsEnabled={hapticsEnabled}
          onEnter={() => setScreen('TITLE')}
        />
      )}

      {screen === 'INTRO' && (
        <CinematicIntro
          archive={archive}
          soundEnabled={soundEnabled}
          hapticsEnabled={hapticsEnabled}
          onFinish={() => setScreen('TITLE')}
          onSkipForever={() => {
            updateVisualSettings({ ...visualSettings, skipIntro: true });
            setScreen('TITLE');
          }}
        />
      )}

      {screen === 'TITLE' && (
        <MobileTitle
          mode={mode}
          onSelectMode={(m) => {
            setMode(m);
            if (m !== 'ENDLESS') setIsDaily(false);
          }}
          trialId={trialId}
          onSelectTrial={setTrialId}
          seed={seed}
          onChangeSeed={(val) => {
            setSeed(val);
            setSeedLocked(true);
          }}
          onRandomSeed={() => setSeed(generateRandomSeedCode())}
          seedLocked={seedLocked}
          onToggleSeedLock={() => setSeedLocked((v) => !v)}
          isDaily={isDaily}
          onToggleDaily={handleToggleDaily}
          ascension={ascension}
          onChangeAscension={setAscension}
          startDepth={startDepth}
          onChangeStartDepth={setStartDepth}
          archive={archive}
          tutorialEnabled={tutorialEnabled}
          onToggleTutorial={() => setTutorialEnabled((v) => !v)}
          onToggleSkipDialogues={() => {
            const next = { ...archive, skipSeenDialogues: !archive.skipSeenDialogues };
            saveArchive(next);
            setArchive(next);
          }}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSound}
          visualSettings={visualSettings}
          hapticsEnabled={hapticsEnabled}
          onOpenControls={() => setShowControlsSheet(true)}
          onSelectChassis={(id: ChassisId) => {
            setArchive(selectOperatorChassis(archive, id));
          }}
          onStartGame={handleStartGame}
          onOpenHub={(tab) => {
            setHubInitialTab(tab);
            setScreen('HUB');
          }}
        />
      )}

      {screen === 'HUB' && (
        <MobileHub
          archive={archive}
          initialTab={hubInitialTab}
          hapticsEnabled={hapticsEnabled}
          onUpdateArchive={setArchive}
          onBack={() => setScreen('TITLE')}
          onLaunchRun={handleStartGame}
          onLaunchChapter={(depth) => {
            if (depth > 0 && !canAffordBodyReconstruction(archive, depth)) return;
            setMode('CAMPAIGN');
            launchCampaignAtDepth(depth, archive);
          }}
        />
      )}

      {screen === 'PLAYING' && (
        <MobileGameCanvas
          key={runCounter}
          mode={mode}
          seed={mode === 'SPRINT_500' ? 'SPR-500' : seed}
          chassis={archive.selectedChassis}
          ascension={ascension}
          startDepth={mode === 'CAMPAIGN' ? startDepth : 0}
          reconstructedFromElevator={mode === 'CAMPAIGN' && startDepth > 0 && reconstructedFromElevator}
          trialId={mode === 'TRIAL' ? trialId : undefined}
          skipSeenDialogues={archive.skipSeenDialogues}
          enableTutorial={tutorialEnabled}
          onTutorialComplete={handleTutorialComplete}
          archive={archive}
          visualSettings={visualSettings}
          hapticsEnabled={hapticsEnabled}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSound}
          onOpenControlsSheet={() => setShowControlsSheet(true)}
          onUpdateVisualSettings={updateVisualSettings}
          onFinishRun={handleFinishRun}
          onElevatorBuilt={(depth, archiveIsoSpent, archiveMatSpent, isCorporateFunded) => {
            setArchive((prev) => {
              const next = recordBuiltElevator(prev, depth, archiveIsoSpent, archiveMatSpent, isCorporateFunded);
              saveArchive(next);
              return next;
            });
          }}
          onCinematicSeen={(id) => {
            setArchive((prev) => {
              const next = markCinematicSeen(prev, id);
              saveArchive(next);
              return next;
            });
          }}
          onContinueFromElevator={(depth) => launchCampaignAtDepth(depth, archive)}
          onExitToTitle={() => setScreen('TITLE')}
          onGoToHub={() => {
            setHubInitialTab('SHOP');
            setScreen('HUB');
          }}
          onRestartRun={() => {
            if (mode === 'CAMPAIGN') {
              launchCampaignAtDepth(startDepth, archive);
            } else {
              resolveRunSeed();
              setReconstructedFromElevator(false);
              setRunCounter((c) => c + 1);
            }
          }}
          onRegisterBackHandler={(fn) => {
            canvasBackHandlerRef.current = fn;
          }}
        />
      )}

      {screen === 'DUEL' && (
        <MultiplayerArena
          key={runCounter}
          seed={seed}
          chassis={archive.selectedChassis}
          archive={archive}
          visualSettings={visualSettings}
          isMobile
          hapticsEnabled={hapticsEnabled}
          initialRoomCode={inviteRoomCode}
          initialSubMode={inviteSubMode}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSound}
          onExit={() => setScreen('TITLE')}
        />
      )}

      {showControlsSheet && (
        <MobileControlsSheet
          visualSettings={visualSettings}
          onUpdateVisualSettings={updateVisualSettings}
          hapticsEnabled={hapticsEnabled}
          onToggleHaptics={toggleHaptics}
          onClose={() => setShowControlsSheet(false)}
        />
      )}
    </>
  );
};

