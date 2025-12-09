import React, { useState, useEffect, useMemo } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, ScrollView, Alert, Dimensions, SafeAreaView, TextInput, LogBox } from 'react-native';
import * as SQLite from 'expo-sqlite';
import * as Device from 'expo-device'; 
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { LineChart } from 'react-native-chart-kit';
import { ref, push, onValue, update } from 'firebase/database';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth';
import { database as rtdb, auth } from './firebaseConfig';

LogBox.ignoreLogs(['Method writeAsStringAsync']);

const SCREEN_WIDTH = Dimensions.get('window').width;

const MODEL = Device.modelName ? Device.modelName : "Generic Phone";
const OS = Device.osName ? Device.osName : "Android/iOS";
const DEVICE_ID = MODEL.replace(/\s/g, '') + "_" + Math.floor(Math.random() * 1000); 

const DEVICE_INFO = {
  id: String(DEVICE_ID),
  name: String(MODEL),
  os: String(OS)
};

const COLORS = ['#2196F3', '#F44336', '#4CAF50', '#FF9800', '#9C27B0'];

export default function App() {
  const [db, setDb] = useState(null);
  const [user, setUser] = useState(null); 
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoginMode, setIsLoginMode] = useState(true);

  const [currentSpeed, setCurrentSpeed] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [history, setHistory] = useState([]); 
  const [stats, setStats] = useState({ min: 0, max: 0, avg: 0, count: 0 });
  
  const [filterDevice, setFilterDevice] = useState('all');
  const [uniqueDevices, setUniqueDevices] = useState([]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => setUser(u));
    return unsubscribe;
  }, []);

  const handleAuth = async () => {
    try {
      if (isLoginMode) {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        await createUserWithEmailAndPassword(auth, email, password);
      }
    } catch (error) {
      Alert.alert("Помилка", error.message);
    }
  };

  const handleLogout = () => {
    signOut(auth);
    setHistory([]);
    setIsRecording(false);
  };

  useEffect(() => {
    const initDb = async () => {
      const database = await SQLite.openDatabaseAsync('wind_sensor_lab6_FIXED.db');
      setDb(database);
      
      await database.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS wind_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT, 
          timestamp INTEGER, 
          speed REAL,
          device_id TEXT,
          device_name TEXT,
          os_version TEXT,
          synced INTEGER DEFAULT 0 
        );
      `);
      if (user) loadLocalData(database);
    };
    initDb();
  }, [user]);

  useEffect(() => {
    if (!user || !db) return;
    const remoteRef = ref(rtdb, `users/${user.uid}/logs`);
    const unsubscribe = onValue(remoteRef, async (snapshot) => {
      const data = snapshot.val();
      if (!data) return;

      const localData = await db.getAllAsync('SELECT timestamp, device_id FROM wind_logs');
      const localSet = new Set(localData.map(i => `${i.timestamp}_${i.device_id}`));

      for (const key in data) {
        const item = data[key];
        const uniqueKey = `${item.timestamp}_${item.device_id}`;
        if (!localSet.has(uniqueKey)) {
          await db.runAsync(
            'INSERT INTO wind_logs (timestamp, speed, device_id, device_name, os_version, synced) VALUES (?, ?, ?, ?, ?, 1)',
            item.timestamp, item.speed, item.device_id, item.device_name, item.os_version
          );
        }
      }
      loadLocalData(db);
    });
    return () => unsubscribe();
  }, [user, db]);

  const syncToCloud = async (isManual = false) => {
    if (!user || !db) return;
    
    const unsynced = await db.getAllAsync('SELECT * FROM wind_logs WHERE synced = 0');
    
    if (!isManual && unsynced.length < 20) {
      console.log(`Накопичено ${unsynced.length}/20.`);
      return;
    }

    if (isManual && unsynced.length === 0) {
      Alert.alert("Інфо", "Всі дані вже синхронізовані!");
      return;
    }

    const updates = {};
    const idsToUpdate = [];

    unsynced.forEach(item => {
      const newKey = push(ref(rtdb, `users/${user.uid}/logs`)).key;
      updates[`users/${user.uid}/logs/${newKey}`] = {
        timestamp: item.timestamp,
        speed: item.speed,
        device_id: item.device_id,
        device_name: item.device_name,
        os_version: item.os_version
      };
      idsToUpdate.push(item.id);
    });

    try {
      await update(ref(rtdb), updates);
      for (const id of idsToUpdate) {
        await db.runAsync('UPDATE wind_logs SET synced = 1 WHERE id = ?', id);
      }
      
      if (isManual) {
        Alert.alert("Успіх", `Відправлено ${unsynced.length} записів.`);
      } else {
        console.log(`Авто-сінк: ${unsynced.length} записів відправлено.`);
      }
      
      loadLocalData(db);
    } catch (e) {
      if (isManual) Alert.alert("Помилка", "Немає зв'язку з хмарою.");
    }
  };

  useEffect(() => {
    let interval;
    if (isRecording && db) {
      interval = setInterval(() => {
        const gust = (Math.random() - 0.5) * 10;
        let newSpeed = Math.max(0, Math.min(30, currentSpeed + gust));
        setCurrentSpeed(newSpeed);
        saveToDb(newSpeed);
      }, 3000);
    }
    return () => clearInterval(interval);
  }, [isRecording, db, currentSpeed]);

  const saveToDb = async (speed) => {
    if (!db) return;
    try {
      await db.runAsync(
        'INSERT INTO wind_logs (timestamp, speed, device_id, device_name, os_version, synced) VALUES (?, ?, ?, ?, ?, 0)', 
        Date.now(), speed, DEVICE_INFO.id, DEVICE_INFO.name, DEVICE_INFO.os
      );
      syncToCloud(false); 
      loadLocalData(db);
    } catch (e) { 
        console.error("DB Error:", e); 
    }
  };

  const loadLocalData = async (database) => {
    if (!database) return;
    let query = 'SELECT * FROM wind_logs';
    let args = [];
    if (filterDevice !== 'all') {
      query += ' WHERE device_id = ?';
      args.push(filterDevice);
    }
    query += ' ORDER BY timestamp DESC LIMIT 50';

    const logs = await database.getAllAsync(query, args);
    setHistory(logs.reverse());

    const allDevices = await database.getAllAsync('SELECT DISTINCT device_id, device_name FROM wind_logs');
    setUniqueDevices(allDevices);

    if (logs.length > 0) {
      const speeds = logs.map(l => l.speed);
      setStats({
        min: Math.min(...speeds),
        max: Math.max(...speeds),
        avg: speeds.reduce((a, b) => a + b, 0) / speeds.length,
        count: speeds.length
      });
    } else {
      setStats({ min: 0, max: 0, avg: 0, count: 0 });
    }
  };

  const exportCsv = async () => {
    if (!db) return;
    try {
      const data = await db.getAllAsync('SELECT * FROM wind_logs');
      if (data.length === 0) {
        Alert.alert("Помилка", "Історія порожня!");
        return;
      }
      let csv = "ID,Timestamp,Speed(m/s),Device,Synced\n";
      data.forEach(item => {
        const date = new Date(item.timestamp).toLocaleString().replace(/,/g, '');
        csv += `${item.id},"${date}",${item.speed.toFixed(2)},"${item.device_name}",${item.synced}\n`;
      });
      const fileUri = FileSystem.cacheDirectory + 'wind_sync_export.csv';
      await FileSystem.writeAsStringAsync(fileUri, csv);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri);
      }
    } catch (e) {
      Alert.alert("Помилка", e.message);
    }
  };

  const clearDb = () => {
    Alert.alert(
      "Очищення", "Видалити локальні дані?",
      [
        { text: "Ні", style: "cancel" },
        { 
          text: "Так", style: 'destructive',
          onPress: async () => {
            if (db) {
              await db.runAsync('DELETE FROM wind_logs;');
              loadLocalData(db);
            }
          } 
        }
      ]
    );
  };

  const chartData = useMemo(() => {
    if (history.length === 0) return null;
    return {
      labels: history.map((h, i) => i % 5 === 0 ? new Date(h.timestamp).getSeconds() + 's' : ''),
      datasets: [{
        data: history.map(h => h.speed),
        color: (opacity = 1) => `rgba(0, 0, 0, ${opacity})`,
      }],
      legend: ["Швидкість вітру"]
    };
  }, [history]);

  if (!user) {
    return (
      <View style={styles.authContainer}>
        <Text style={styles.authTitle}>WindSync Login</Text>
        <TextInput 
          placeholder="Email" value={email} onChangeText={setEmail} 
          style={styles.input} autoCapitalize="none"
        />
        <TextInput 
          placeholder="Password" value={password} onChangeText={setPassword} 
          style={styles.input} secureTextEntry
        />
        <TouchableOpacity style={styles.authBtn} onPress={handleAuth}>
          <Text style={styles.btnText}>{isLoginMode ? "Увійти" : "Зареєструватись"}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setIsLoginMode(!isLoginMode)}>
          <Text style={styles.switchText}>{isLoginMode ? "Створити акаунт" : "Увійти в акаунт"}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView>
        <View style={styles.header}>
          <Text style={styles.title}>Синхронізація (Lab 6)</Text>
          <TouchableOpacity onPress={handleLogout} style={styles.logoutBtn}>
            <Text style={{color:'white', fontSize: 12}}>Вихід</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.subHeader}>Користувач: {user.email}</Text>

        <View style={styles.card}>
          <Text style={styles.label}>Швидкість (цей пристрій):</Text>
          <Text style={styles.bigValue}>{currentSpeed.toFixed(1)} <Text style={styles.unit}>м/с</Text></Text>
          
          <View style={styles.row}>
            <TouchableOpacity 
              style={[styles.btn, isRecording ? styles.btnStop : styles.btnStart, {flex: 1, marginRight: 5}]}
              onPress={() => setIsRecording(!isRecording)}
            >
              <Text style={styles.btnText}>{isRecording ? "СТОП" : "СТАРТ"}</Text>
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={[styles.btn, {backgroundColor: '#607D8B', flex: 1, marginLeft: 5}]} 
              onPress={() => syncToCloud(true)} 
            >
              <Text style={styles.btnText}>СІНК ☁️</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Джерела даних</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <TouchableOpacity 
              style={[styles.chip, filterDevice === 'all' && styles.activeChip]}
              onPress={() => setFilterDevice('all')}
            >
              <Text style={filterDevice === 'all' ? styles.activeText : styles.text}>Всі</Text>
            </TouchableOpacity>
            {uniqueDevices.map((dev) => (
              <TouchableOpacity 
                key={dev.device_id}
                style={[styles.chip, filterDevice === dev.device_id && styles.activeChip]}
                onPress={() => setFilterDevice(dev.device_id)}
              >
                <Text style={filterDevice === dev.device_id ? styles.activeText : styles.text}>
                  {dev.device_name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Графік</Text>
          {chartData ? (
            <LineChart
              data={chartData}
              width={SCREEN_WIDTH - 60} 
              height={220}
              chartConfig={{
                backgroundColor: "#fff",
                backgroundGradientFrom: "#fff",
                backgroundGradientTo: "#fff",
                decimalPlaces: 1,
                color: (opacity = 1) => `rgba(33, 150, 243, ${opacity})`,
                labelColor: (opacity = 1) => `rgba(0, 0, 0, ${opacity})`,
                propsForDots: { r: "3" }
              }}
              bezier
              style={styles.chart}
            />
          ) : <Text style={styles.noData}>Немає даних</Text>}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Статистика</Text>
          <View style={styles.statsGrid}>
            <View style={styles.statItem}><Text>Мін</Text><Text style={styles.statValue}>{stats.min.toFixed(1)}</Text></View>
            <View style={styles.statItem}><Text>Сер</Text><Text style={styles.statValue}>{stats.avg.toFixed(1)}</Text></View>
            <View style={styles.statItem}><Text>Макс</Text><Text style={styles.statValue}>{stats.max.toFixed(1)}</Text></View>
            <View style={styles.statItem}><Text>К-сть</Text><Text style={styles.statValue}>{stats.count}</Text></View>
          </View>
        </View>

        <View style={styles.controls}>
          <TouchableOpacity style={[styles.btn, styles.btnExport]} onPress={exportCsv}>
            <Text style={styles.btnText}>Експорт CSV</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.btn, styles.btnClear]} onPress={clearDb}>
            <Text style={styles.btnText}>Очистити БД</Text>
          </TouchableOpacity>
        </View>
        
        <View style={{height: 50}}/>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f2f2f2' },
  authContainer: { flex: 1, justifyContent: 'center', padding: 20 },
  authTitle: { fontSize: 28, fontWeight: 'bold', textAlign: 'center', marginBottom: 20 },
  input: { backgroundColor: 'white', padding: 15, borderRadius: 10, marginBottom: 10, borderWidth: 1, borderColor: '#ddd' },
  authBtn: { backgroundColor: '#2196F3', padding: 15, borderRadius: 10, alignItems: 'center' },
  switchText: { textAlign: 'center', marginTop: 15, color: '#2196F3' },
  header: { padding: 20, paddingTop: 40, backgroundColor: 'white', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 20, fontWeight: 'bold' },
  subHeader: { paddingHorizontal: 20, fontSize: 12, color: '#666', marginBottom: 10 },
  logoutBtn: { backgroundColor: '#F44336', padding: 8, borderRadius: 5 },
  card: { backgroundColor: 'white', margin: 10, padding: 15, borderRadius: 12, elevation: 3 },
  label: { fontSize: 16, color: '#666', textAlign: 'center' },
  bigValue: { fontSize: 40, fontWeight: 'bold', color: '#333', textAlign: 'center', marginVertical: 10 },
  unit: { fontSize: 18, color: '#888' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  btn: { padding: 12, borderRadius: 8, alignItems: 'center', marginVertical: 5 },
  btnStart: { backgroundColor: '#4CAF50' },
  btnStop: { backgroundColor: '#F44336' },
  btnExport: { backgroundColor: '#2196F3', flex: 1, marginRight: 5 },
  btnClear: { backgroundColor: '#9E9E9E', flex: 1, marginLeft: 5 },
  btnText: { color: 'white', fontWeight: 'bold' },
  sectionTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 10 },
  chart: { marginVertical: 8, borderRadius: 16 },
  noData: { textAlign: 'center', padding: 20, color: '#999' },
  statsGrid: { flexDirection: 'row', justifyContent: 'space-between' },
  statItem: { alignItems: 'center', flex: 1 },
  statValue: { fontSize: 18, fontWeight: 'bold', color: '#333' },
  chip: { padding: 8, paddingHorizontal: 15, borderRadius: 20, backgroundColor: '#eee', marginRight: 10 },
  activeChip: { backgroundColor: '#2196F3' },
  text: { color: 'black' },
  activeText: { color: 'white', fontWeight: 'bold' },
  controls: { flexDirection: 'row', margin: 10 }
});
