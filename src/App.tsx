/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef, useMemo } from 'react';
import { 
  collection, 
  addDoc, 
  getDocs, 
  onSnapshot, 
  query, 
  orderBy, 
  doc, 
  updateDoc, 
  deleteDoc,
  serverTimestamp,
  getDocFromServer
} from 'firebase/firestore';
import { signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { db, auth } from './firebase';

// Helper for formatting Google Drive URLs
function formatUrl(url: string) {
  if (url.includes('drive.google.com')) {
    let fileId = "";
    if (url.includes('/d/')) {
      fileId = url.split('/d/')[1].split('/')[0];
    } else if (url.includes('id=')) {
      fileId = url.split('id=')[1].split('&')[0];
    }
    if (fileId) return `https://drive.google.com/file/d/${fileId}/preview`;
  }
  return url;
}

export default function App() {
  const [isTeacher, setIsTeacher] = useState(false);
  const [userType, setUserType] = useState('');
  const [userName, setUserName] = useState('');
  const [currentView, setCurrentView] = useState('');
  const [arkibBahan, setArkibBahan] = useState<any[]>([]);
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [selectedExercise, setSelectedExercise] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [showTeacherLogin, setShowTeacherLogin] = useState(false);
  const [toast, setToast] = useState({ message: '', visible: false });
  const [gradingModal, setGradingModal] = useState<any>(null);

  // Form states
  const [noteData, setNoteData] = useState({ sinopsis: '', watak: '', perwatakan: '' });
  const [answer, setAnswer] = useState('');
  const [newMaterial, setNewMaterial] = useState({ title: '', url: '' });
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('Semua');

  const GURU_PASS = "guruNovel";

  const logout = () => {
    setLoggedIn(false);
    setIsTeacher(false);
    setUserName('');
    setUserType('');
    setCurrentView('');
    showToast("Log keluar berjaya.");
  };

  useEffect(() => {
    // Test connection
    async function testConnection() {
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (error) {
        if(error instanceof Error && error.message.includes('the client is offline')) {
          console.error("Please check your Firebase configuration.");
        }
      }
    }
    testConnection();

    let unsubMaterials: () => void = () => {};
    let unsubSubmissions: () => void = () => {};

    // Listen for materials - use orderBy for server-side performance
    const qMaterials = query(collection(db, 'materials'), orderBy('tarikh', 'desc'));
    unsubMaterials = onSnapshot(qMaterials, { includeMetadataChanges: true }, (snapshot) => {
      const materials = snapshot.docs.map(doc => ({ 
        id: doc.id, 
        ...doc.data(),
        isNew: snapshot.metadata.hasPendingWrites // Mark as new if it's a local optimistic update
      }));
      setArkibBahan(materials);
    }, (error) => {
      // Fallback if index is not yet ready or other error
      console.warn("Materials listener error (falling back to client-side sort):", error);
      unsubMaterials(); // Unsubscribe from the failing listener
      const qFallback = query(collection(db, 'materials'));
      unsubMaterials = onSnapshot(qFallback, (snap) => {
        const materials = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        materials.sort((a: any, b: any) => {
          const dateA = a.tarikh ? new Date(a.tarikh).getTime() : 0;
          const dateB = b.tarikh ? new Date(b.tarikh).getTime() : 0;
          return dateB - dateA;
        });
        setArkibBahan(materials);
      });
    });

    // Listen for submissions
    const qSubmissions = query(collection(db, 'submissions'), orderBy('tarikh', 'desc'));
    unsubSubmissions = onSnapshot(qSubmissions, (snapshot) => {
      const subs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setSubmissions(subs);
    }, (error) => {
      console.warn("Submissions listener error (falling back to client-side sort):", error);
      unsubSubmissions(); // Unsubscribe from failing listener
      const qFallback = query(collection(db, 'submissions'));
      unsubSubmissions = onSnapshot(qFallback, (snap) => {
        const subs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        subs.sort((a: any, b: any) => {
          const dateA = a.tarikh ? new Date(a.tarikh).getTime() : 0;
          const dateB = b.tarikh ? new Date(b.tarikh).getTime() : 0;
          return dateB - dateA;
        });
        setSubmissions(subs);
      });
    });

    return () => {
      unsubMaterials();
      unsubSubmissions();
    };
  }, []);

  const showToast = (message: string) => {
    setToast({ message, visible: true });
    setTimeout(() => setToast({ message: '', visible: false }), 3000);
  };

  const enterSystem = (type: string) => {
    if (!userName.trim()) return showToast("Sila isi nama anda.");
    setUserType(type);
    setIsTeacher(false);
    setLoggedIn(true);
    setCurrentView('nota');
  };

  const verifyTeacher = (pass: string) => {
    if (pass === GURU_PASS) {
      setIsTeacher(true);
      setUserName("Cikgu Wan Bee");
      setLoggedIn(true);
      setCurrentView('semakan');
    } else {
      showToast("Katalaluan Salah!");
    }
  };

  const addMaterialViaUrl = async (kat: string) => {
    if (!newMaterial.title.trim() || !newMaterial.url.trim()) return showToast("Sila isi Tajuk & URL.");
    
    // Visual feedback: Show loader briefly for "instant" feel
    setLoading(true);
    const titleToSave = newMaterial.title;
    const urlToSave = newMaterial.url;
    
    // Clear inputs immediately for "instant" feel
    setNewMaterial({ title: '', url: '' });

    try {
      // Fire and forget (mostly) - Firestore handles latency compensation
      addDoc(collection(db, 'materials'), {
        nama: titleToSave,
        url: urlToSave,
        kategori: kat,
        tarikh: new Date().toISOString()
      }).catch(err => {
        console.error(err);
        showToast("Ralat latar belakang: Gagal simpan.");
      });

      // Hide loading screen after a very short fixed delay (e.g., 600ms)
      // This gives the user feedback that something happened without waiting for the network
      setTimeout(() => {
        setLoading(false);
        showToast("Bahan sedang diproses...");
      }, 600);

    } catch (err) {
      console.error(err);
      setLoading(false);
      showToast("Gagal memproses bahan.");
    }
  };

  const deleteMaterial = async (id: string) => {
    if (confirm("Padam bahan ini?")) {
      setLoading(true);
      try {
        await deleteDoc(doc(db, 'materials', id));
        showToast("Bahan dipadam.");
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
  };

  const saveNote = async () => {
    setLoading(true);
    try {
      await addDoc(collection(db, 'notes'), {
        userName,
        userType,
        ...noteData,
        tarikh: serverTimestamp()
      });
      showToast("Nota disimpan!");
    } catch (err) {
      console.error(err);
      showToast("Gagal menyimpan nota.");
    } finally {
      setLoading(false);
    }
  };

  const submitAnswer = async () => {
    if (!answer.trim()) return showToast("Isi jawapan.");
    setLoading(true);
    try {
      await addDoc(collection(db, 'submissions'), {
        nama: userName,
        userType: userType,
        jawapan: answer,
        status: 'Baru',
        tarikh: new Date().toISOString(),
        markah: 0,
        bintang: 0,
        kekuatan: '',
        kelemahan: '',
        intervensi: ''
      });
      showToast("Hantar berjaya!");
      setCurrentView('prestasi');
    } catch (err) {
      console.error(err);
      showToast("Gagal menghantar.");
    } finally {
      setLoading(false);
    }
  };

  const submitGrade = async (id: string, data: any) => {
    setLoading(true);
    try {
      await updateDoc(doc(db, 'submissions', id), {
        ...data,
        status: 'Selesai'
      });
      showToast("Gred disimpan!");
      setGradingModal(null);
    } catch (err) {
      console.error(err);
      showToast("Gagal menyimpan gred.");
    } finally {
      setLoading(false);
    }
  };

  // Memoize filtered lists for faster rendering - MUST be before early returns
  const exercises = useMemo(() => arkibBahan.filter(b => b.kategori === 'Soalan'), [arkibBahan]);
  const tips = useMemo(() => arkibBahan.filter(b => b.kategori === 'Tips'), [arkibBahan]);

  const filteredMaterials = useMemo(() => {
    return arkibBahan.filter(b => {
      const matchesSearch = b.nama.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesCategory = filterCategory === 'Semua' || b.kategori === filterCategory;
      return matchesSearch && matchesCategory;
    });
  }, [arkibBahan, searchQuery, filterCategory]);

  if (!loggedIn) {
    return (
      <div className="fixed inset-0 bg-blue-900 flex items-center justify-center z-50 font-sans">
        <div className="bg-white p-8 rounded-2xl shadow-2xl w-full max-w-md text-center">
          <div 
            className="cursor-pointer select-none mb-6 inline-block" 
            title="Dwi-klik untuk Guru"
            onDoubleClick={() => setShowTeacherLogin(true)}
          >
            <div className="w-20 h-20 bg-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-2 text-white shadow-lg transition transform hover:scale-105">
              <svg xmlns="http://www.w3.org/2000/svg" className="w-12 h-12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>
            </div>
            <h1 className="text-3xl font-bold text-blue-900 uppercase tracking-tighter">SAKAN</h1>
            <p className="text-[10px] text-gray-400 font-bold tracking-widest uppercase">Analisis Kajian Novel</p>
          </div>
          
          {!showTeacherLogin ? (
            <div id="student-login-form">
              <input 
                type="text" 
                placeholder="Nama Penuh Pelajar" 
                className="w-full p-3 border rounded-xl mb-4 focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
              />
              <div className="flex gap-2 mb-6">
                <button onClick={() => enterSystem('UASA')} className="flex-1 bg-green-600 hover:bg-green-700 text-white font-bold py-3 rounded-xl transition shadow-md text-xs uppercase tracking-wider">Masuk (UASA)</button>
                <button onClick={() => enterSystem('SPM')} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 rounded-xl transition shadow-md text-xs uppercase tracking-wider">Masuk (SPM)</button>
              </div>
              <p className="text-[10px] text-gray-400 font-bold uppercase tracking-tight">Sistem dibangunkan oleh Cikgu Wan Bee 2026</p>
            </div>
          ) : (
            <div id="teacher-login-form" className="border-t pt-6">
              <h2 className="text-xs font-bold mb-4 text-gray-600 uppercase tracking-widest">Akses Kawalan Guru</h2>
              <input 
                type="password" 
                id="teacher-pass" 
                placeholder="Katalaluan Guru" 
                className="w-full p-3 border rounded-xl mb-3 focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                onKeyDown={(e) => e.key === 'Enter' && verifyTeacher(e.currentTarget.value)}
              />
              <button 
                onClick={() => verifyTeacher((document.getElementById('teacher-pass') as HTMLInputElement).value)} 
                className="w-full bg-gray-800 text-white py-3 rounded-xl font-bold transition hover:bg-black uppercase text-xs tracking-widest"
              >
                Log Masuk
              </button>
              <button onClick={() => setShowTeacherLogin(false)} className="text-xs text-red-500 mt-4 hover:text-red-700 hover:underline transition-colors font-bold uppercase tracking-widest">Batal</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const menu = isTeacher ? 
    [{id:'semakan', label:'Semakan Kerja', icon:'📝'}, {id:'bahan', label:'Urus Bahan', icon:'📁'}] :
    [
      {id:'nota', label:'Nota Kajian', icon:'📖'}, 
      {id:'latihan', label:'Latihan', icon:'✍️'}, 
      {id:'prestasi', label:'Prestasi & Komen', icon:'📊'},
      {id:'bahan', label:'Tips & Nota', icon:'💡'}
    ];

  return (
    <div className="h-screen flex flex-col overflow-hidden font-sans bg-gray-50 text-gray-800">
      {/* LOADING OVERLAY */}
      {loading && (
        <div className="fixed inset-0 bg-white bg-opacity-80 flex flex-col items-center justify-center z-[200]">
          <div className="animate-spin rounded-full border-4 border-t-4 border-gray-200 border-t-blue-500 h-12 w-12 mb-4"></div>
          <p className="text-sm font-bold text-blue-900 animate-pulse text-center">Memproses Data SAKAN...</p>
        </div>
      )}

      {/* TOAST */}
      <div className={`fixed bottom-5 right-5 bg-black text-white px-6 py-3 rounded-xl shadow-xl transition-all z-[300] text-xs font-bold uppercase tracking-widest ${toast.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-10 pointer-events-none'}`}>
        {toast.message}
      </div>

      <nav className="bg-white shadow-sm border-b px-6 py-4 flex justify-between items-center shrink-0 z-40">
        <div className="flex items-center gap-3">
          <span className="font-bold text-blue-800 text-xl tracking-tighter">SAKAN</span>
          <span className="bg-blue-100 text-blue-700 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest">
            {isTeacher ? "GURU" : userType}
          </span>
        </div>
        <div className="flex items-center gap-4 text-xs font-bold text-gray-500">
          <span>{userName}</span>
          <button onClick={logout} className="text-red-500 hover:underline uppercase">Keluar</button>
        </div>
      </nav>

      <div className="flex flex-1 overflow-hidden">
        <aside className="w-64 bg-white border-r hidden md:block overflow-y-auto shrink-0">
          <div className="p-4 space-y-1">
            {menu.map(m => (
              <button 
                key={m.id}
                onClick={() => setCurrentView(m.id)} 
                className={`w-full flex items-center gap-3 p-3 rounded-xl transition ${currentView === m.id ? 'bg-blue-100 text-blue-800 font-bold' : 'text-gray-500 hover:bg-gray-100'}`}
              >
                <span className="text-lg">{m.icon}</span>
                <span className="text-xs uppercase tracking-tight font-semibold">{m.label}</span>
              </button>
            ))}
          </div>
        </aside>

        <main className="flex-1 overflow-y-auto bg-gray-50 flex flex-col">
          {currentView === 'nota' && (
            <div className="flex-1 overflow-y-auto p-4 md:p-8 bg-gray-50">
              <div className="max-w-4xl mx-auto space-y-6">
                <div className="flex justify-between items-center border-b pb-4">
                  <h1 className="text-2xl font-bold text-blue-900 uppercase">Nota Kajian</h1>
                  <button onClick={saveNote} className="bg-gray-800 text-white px-6 py-2 rounded-xl font-bold uppercase text-xs">Simpan</button>
                </div>
                <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm space-y-6">
                  <div>
                    <label className="font-bold text-blue-900 block mb-2 uppercase text-[10px]">Sinopsis</label>
                    <textarea 
                      className="w-full border p-4 rounded-xl h-40 focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                      value={noteData.sinopsis}
                      onChange={(e) => setNoteData({...noteData, sinopsis: e.target.value})}
                    ></textarea>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <label className="text-[10px] uppercase font-bold text-gray-400">Watak</label>
                      <textarea 
                        className="w-full border p-3 rounded-xl h-24 text-sm"
                        value={noteData.watak}
                        onChange={(e) => setNoteData({...noteData, watak: e.target.value})}
                      ></textarea>
                    </div>
                    <div>
                      <label className="text-[10px] uppercase font-bold text-gray-400">Perwatakan</label>
                      <textarea 
                        className="w-full border p-3 rounded-xl h-24 text-sm"
                        value={noteData.perwatakan}
                        onChange={(e) => setNoteData({...noteData, perwatakan: e.target.value})}
                      ></textarea>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {currentView === 'latihan' && (
            <div className="flex-1 overflow-hidden p-4 md:p-6 bg-gray-50 flex flex-col">
              <div className="flex flex-col h-full space-y-4">
                <h1 className="text-xl font-bold text-blue-900 uppercase tracking-tighter shrink-0">Latihan Novel</h1>
                <div className="bg-white p-3 rounded-2xl border shadow-sm flex items-center gap-3 shrink-0 overflow-x-auto">
                  {exercises.length === 0 ? (
                    <p className="text-[10px] text-gray-400 italic px-4">Tiada latihan tersedia buat masa ini.</p>
                  ) : (
                    exercises.map(ex => (
                      <button 
                        key={ex.id}
                        onClick={() => setSelectedExercise(formatUrl(ex.url))} 
                        className={`px-4 py-2 rounded-xl text-[9px] font-bold uppercase transition border whitespace-nowrap relative ${selectedExercise === formatUrl(ex.url) ? 'bg-blue-600 text-white border-blue-700' : 'bg-gray-50 text-gray-600 border-gray-200'}`}
                      >
                        {ex.nama}
                        {ex.isNew && <span className="absolute -top-1 -right-1 w-2 h-2 bg-red-500 rounded-full animate-pulse"></span>}
                      </button>
                    ))
                  )}
                </div>
                <div className="flex-1 flex flex-col lg:flex-row gap-4 min-h-0 overflow-hidden">
                  <div className="flex-1 bg-white rounded-3xl shadow-sm border border-gray-200 overflow-hidden flex flex-col h-[400px] lg:h-full">
                    <div className="p-3 border-b bg-gray-50 flex justify-between items-center"><h3 className="text-[9px] font-bold text-gray-500 uppercase tracking-widest">Kertas Soalan</h3></div>
                    <div className="flex-1 relative bg-gray-100">
                      {selectedExercise ? (
                        <iframe src={selectedExercise} className="absolute inset-0 w-full h-full border-0"></iframe>
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center p-10 text-center text-gray-400">
                          <p className="text-xs italic">Sila pilih soalan di atas.</p>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex-1 bg-white rounded-3xl shadow-sm border border-gray-200 overflow-hidden flex flex-col h-[400px] lg:h-full">
                    <div className="p-3 border-b bg-gray-50"><h3 className="text-[9px] font-bold text-gray-500 uppercase tracking-widest">Jawapan Anda</h3></div>
                    <div className="flex-1 p-4 md:p-6 flex flex-col space-y-4 overflow-hidden">
                      <textarea 
                        className="flex-1 w-full border-2 border-gray-100 p-6 rounded-2xl focus:ring-4 focus:ring-blue-50 outline-none text-sm leading-relaxed bg-gray-50 resize-none" 
                        placeholder="Tulis jawapan lengkap..."
                        value={answer}
                        onChange={(e) => setAnswer(e.target.value)}
                      ></textarea>
                      <button onClick={submitAnswer} className="w-full bg-green-600 text-white py-4 rounded-2xl font-bold tracking-widest transition hover:bg-green-700 shadow-xl uppercase text-[10px] shrink-0">Hantar Jawapan</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {currentView === 'prestasi' && (
            <div className="flex-1 overflow-y-auto p-4 md:p-8 bg-gray-50">
              <div className="max-w-5xl mx-auto space-y-8">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b pb-6">
                  <h1 className="text-2xl font-bold text-blue-900 uppercase">Unjuran Prestasi</h1>
                  <div className="bg-blue-600 text-white px-6 py-4 rounded-2xl shadow-lg flex items-center gap-4">
                    <div className="text-[10px] font-black uppercase tracking-widest opacity-80">TP Terkini:</div>
                    <div className="text-3xl font-bold">
                      TP {submissions.filter(s => s.nama.trim().toLowerCase() === userName.trim().toLowerCase())[0]?.bintang || '-'}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-6">
                  {submissions.filter(s => s.nama.trim().toLowerCase() === userName.trim().toLowerCase()).length === 0 ? (
                    <div className="bg-white p-20 rounded-[3rem] border border-dashed text-center text-gray-400 italic">Tiada rekod hantaran lagi.</div>
                  ) : (
                    submissions.filter(s => s.nama.trim().toLowerCase() === userName.trim().toLowerCase()).map(s => (
                      <div key={s.id} className="bg-white rounded-[2rem] shadow-sm border border-gray-100 overflow-hidden">
                        <div className="p-6 bg-gray-50 border-b flex justify-between items-center">
                          <h3 className="text-sm font-bold text-blue-900 uppercase">{s.userType} - {new Date(s.tarikh).toLocaleDateString()}</h3>
                          <span className={`text-[10px] font-bold uppercase ${s.status === 'Selesai' ? 'text-green-600' : 'text-orange-500'}`}>{s.status}</span>
                        </div>
                        <div className="p-8 grid grid-cols-1 lg:grid-cols-3 gap-8">
                          <div className="space-y-4">
                            <div className="p-4 bg-blue-50 rounded-2xl text-center border border-blue-100"><p className="text-[9px] font-black text-blue-400 uppercase mb-1">Markah</p><p className="text-3xl font-bold text-blue-900">{s.markah || '0'}<span className="text-xs opacity-50">/30</span></p></div>
                            <div className="p-4 bg-yellow-50 rounded-2xl text-center border border-yellow-100"><p className="text-[9px] font-black text-yellow-600 uppercase mb-1">TP</p><p className="text-xl font-bold text-yellow-700">TP {s.bintang || '-'}</p></div>
                          </div>
                          <div className="lg:col-span-2 space-y-4">
                            <div className="p-5 bg-green-50 rounded-2xl border border-green-100"><label className="text-[9px] font-black text-green-600 uppercase block mb-1">💪 Kekuatan</label><p className="text-xs text-green-900 font-medium">{s.kekuatan || 'Belum diulas.'}</p></div>
                            <div className="p-5 bg-red-50 rounded-2xl border border-red-100"><label className="text-[9px] font-black text-red-600 uppercase block mb-1">⚠️ Kelemahan</label><p className="text-xs text-red-900 font-medium">{s.kelemahan || 'Belum diulas.'}</p></div>
                            <div className="p-5 bg-purple-50 rounded-2xl border border-purple-100"><label className="text-[9px] font-black text-purple-600 uppercase block mb-1">🚀 Intervensi</label><p className="text-xs text-purple-900 font-semibold">{s.intervensi || 'Teruskan usaha!'}</p></div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {currentView === 'semakan' && (
            <div className="flex-1 overflow-y-auto p-4 md:p-8 bg-gray-50">
              <div className="max-w-6xl mx-auto space-y-6">
                <h1 className="text-2xl font-bold text-blue-900 uppercase underline underline-offset-8">Semakan Kerja Murid</h1>
                <div className="bg-white rounded-3xl shadow-sm overflow-hidden border">
                  <table className="w-full text-left">
                    <thead className="bg-gray-50 border-b text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                      <tr>
                        <th className="p-5">Nama Pelajar</th>
                        <th className="p-5">Tarikh</th>
                        <th className="p-5">Status</th>
                        <th className="p-5 text-right">Tindakan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {submissions.map(s => (
                        <tr key={s.id} className="border-t hover:bg-gray-50 transition">
                          <td className="p-5 font-bold text-sm text-gray-800">{s.nama}</td>
                          <td className="p-5 text-[11px] text-gray-500">{new Date(s.tarikh).toLocaleDateString()}</td>
                          <td className={`p-5 text-[10px] font-bold uppercase ${s.status === 'Selesai' ? 'text-green-600' : 'text-orange-500'}`}>{s.status}</td>
                          <td className="p-5 text-right">
                            <button 
                              onClick={() => setGradingModal(s)} 
                              className="bg-blue-600 text-white px-5 py-2 rounded-xl text-[10px] font-bold transition hover:bg-black uppercase"
                            >
                              Semak
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {currentView === 'bahan' && (
            <div className="flex-1 overflow-y-auto p-4 md:p-8 bg-gray-50">
              <div className="max-w-4xl mx-auto space-y-8">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <h1 className="text-2xl font-bold text-blue-900 uppercase">Koleksi Bahan</h1>
                  
                  <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
                    <div className="relative flex-1 sm:w-64">
                      <input 
                        type="text" 
                        placeholder="Cari bahan..." 
                        className="w-full pl-10 pr-10 py-2 bg-white border rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 transition-all"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                      </svg>
                      {searchQuery && (
                        <button 
                          onClick={() => setSearchQuery('')}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    
                    <select 
                      className="bg-white border rounded-xl px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 transition-all font-bold text-gray-600"
                      value={filterCategory}
                      onChange={(e) => setFilterCategory(e.target.value)}
                    >
                      <option value="Semua">Semua Kategori</option>
                      <option value="Soalan">Latihan</option>
                      <option value="Tips">Tips & Nota</option>
                    </select>
                  </div>
                </div>

                {isTeacher && (
                  <div className="bg-white p-10 rounded-3xl shadow-sm border-2 border-dashed text-center">
                    <h2 className="font-bold text-blue-900 mb-6 uppercase text-[10px] tracking-widest">Tambah Bahan URL</h2>
                    <div className="max-w-md mx-auto space-y-4">
                      <input 
                        type="text" 
                        placeholder="Tajuk" 
                        className="w-full p-4 border rounded-2xl text-sm outline-none" 
                        value={newMaterial.title}
                        onChange={(e) => setNewMaterial({...newMaterial, title: e.target.value})}
                      />
                      <input 
                        type="url" 
                        placeholder="URL PDF (Drive Preview)" 
                        className="w-full p-4 border rounded-2xl text-sm outline-none" 
                        value={newMaterial.url}
                        onChange={(e) => setNewMaterial({...newMaterial, url: e.target.value})}
                      />
                      <div className="grid grid-cols-2 gap-4">
                        <button onClick={() => addMaterialViaUrl('Soalan')} className="bg-blue-900 text-white py-4 rounded-2xl text-[10px] font-bold uppercase">Latihan</button>
                        <button onClick={() => addMaterialViaUrl('Tips')} className="bg-green-700 text-white py-4 rounded-2xl text-[10px] font-bold uppercase">Tips/Nota</button>
                      </div>
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3">
                  {filteredMaterials.length === 0 ? (
                    <div className="bg-white p-10 rounded-3xl border border-dashed text-center text-gray-400 italic">
                      Tiada bahan ditemui untuk carian ini.
                    </div>
                  ) : (
                    filteredMaterials.map(b => (
                      <div key={b.id} className="bg-white p-4 rounded-2xl border flex justify-between items-center transition hover:shadow-lg relative">
                        {b.isNew && <span className="absolute top-2 left-2 w-2 h-2 bg-red-500 rounded-full animate-pulse"></span>}
                        <div className="flex items-center gap-4">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg ${b.kategori === 'Soalan' ? 'bg-blue-50 text-blue-600' : 'bg-green-50 text-green-600'}`}>
                            {b.kategori === 'Soalan' ? '📄' : '💡'}
                          </div>
                          <div>
                            <p className="text-sm font-bold text-gray-800 leading-tight">{b.nama}</p>
                            <p className="text-[9px] text-gray-400 uppercase font-black">{new Date(b.tarikh).toLocaleDateString()}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <a href={b.url.replace('/preview', '/view')} target="_blank" rel="noreferrer" className="bg-blue-900 text-white px-5 py-2 rounded-full text-[10px] font-bold uppercase">Buka</a>
                          {isTeacher && <button onClick={() => deleteMaterial(b.id)} className="text-red-400 p-2 hover:bg-red-50">🗑️</button>}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* GRADING MODAL */}
      {gradingModal && (
        <div className="fixed inset-0 bg-black bg-opacity-80 flex items-center justify-center z-[150] p-4 backdrop-blur-sm">
          <div className="bg-white rounded-[3rem] w-full max-w-4xl p-10 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex justify-between items-center mb-8 border-b pb-4">
              <h2 className="text-xl font-bold text-blue-900 uppercase tracking-widest">Semakan: {gradingModal.nama}</h2>
              <button onClick={() => setGradingModal(null)} className="text-gray-300 text-5xl hover:text-red-500 transition-colors">&times;</button>
            </div>
            <div className="bg-gray-50 p-8 rounded-2xl mb-8 text-sm italic leading-relaxed text-gray-600 border shadow-inner">
              {gradingModal.jawapan}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mb-6">
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase block mb-2">Markah (0-30)</label>
                <input 
                  type="number" 
                  id="m" 
                  min="0" 
                  max="30" 
                  defaultValue={gradingModal.markah || 0} 
                  className="w-full border p-4 rounded-2xl font-bold text-2xl" 
                  onChange={(e) => {
                    const mark = parseInt(e.target.value);
                    let tp = 1;
                    if(mark >= 25) tp = 6; else if(mark >= 20) tp = 5; else if(mark >= 15) tp = 4; else if(mark >= 11) tp = 3; else if(mark >= 6) tp = 2;
                    (document.getElementById('s') as HTMLSelectElement).value = tp.toString();
                  }}
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase block mb-2">TP</label>
                <select id="s" className="w-full border p-4 rounded-2xl font-bold" defaultValue={gradingModal.bintang || 1}>
                  <option value="6">TP 6 (Cemerlang)</option>
                  <option value="5">TP 5 (Kepujian)</option>
                  <option value="4">TP 4 (Baik)</option>
                  <option value="3">TP 3 (Memuaskan)</option>
                  <option value="2">TP 2 (Minimum)</option>
                  <option value="1">TP 1 (Tiada)</option>
                </select>
              </div>
            </div>
            <div className="space-y-4 mb-10">
              <input type="text" id="str" defaultValue={gradingModal.kekuatan || ''} className="w-full border p-3 rounded-xl text-sm" placeholder="Kekuatan..." />
              <input type="text" id="weak" defaultValue={gradingModal.kelemahan || ''} className="w-full border p-3 rounded-xl text-sm" placeholder="Kelemahan..." />
              <textarea id="inter" className="w-full border p-3 rounded-xl text-sm h-20" placeholder="Intervensi..." defaultValue={gradingModal.intervensi || ''}></textarea>
            </div>
            <button 
              onClick={() => submitGrade(gradingModal.id, {
                markah: parseInt((document.getElementById('m') as HTMLInputElement).value),
                bintang: parseInt((document.getElementById('s') as HTMLSelectElement).value),
                kekuatan: (document.getElementById('str') as HTMLInputElement).value,
                kelemahan: (document.getElementById('weak') as HTMLInputElement).value,
                intervensi: (document.getElementById('inter') as HTMLTextAreaElement).value
              })} 
              className="w-full bg-blue-900 text-white py-6 rounded-3xl font-bold shadow-2xl uppercase text-[10px]"
            >
              Sahkan Semakan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
