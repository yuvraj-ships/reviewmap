/**
 * A made-up Flutter app with the mistakes phone apps often ship with. Used for the "Flutter app"
 * example report and the tests. Every key is random junk made at runtime, never a real key, and no
 * key-shaped string is written literally in this file.
 */
import type { Project, ProjectFile } from '../core/ship/types.js';

function junk(seed: number, len: number): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = seed;
  let out = '';
  for (let i = 0; i < len; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    out += abc[s % abc.length];
  }
  return out;
}

export function flutterApp(): Project {
  const openai = ['sk', 'proj', junk(41, 64)].join('-');
  const gemini = ['AI', 'za', 'Sy', junk(43, 33)].join('');
  const anon = ['sb', 'publishable', junk(47, 30)].join('_');

  const files: ProjectFile[] = [
    {
      path: 'pubspec.yaml',
      text: `name: snap_chef
description: "A new Flutter project."
publish_to: 'none'
version: 1.0.0+1

environment:
  sdk: ^3.9.0

dependencies:
  flutter:
    sdk: flutter
  supabase_flutter: ^2.10.0
  flutter_dotenv: ^6.0.0
  google_generative_ai: ^0.4.7
  shared_preferences: ^2.5.3
  in_app_purchase: ^3.2.3
  google_sign_in: ^7.2.0
  image_picker: ^1.2.0
  http: ^1.5.0
  connectivity_plus: ^7.0.0
  url_launcher: ^6.3.2

flutter:
  uses-material-design: true
  assets:
    - .env
    - assets/images/
`,
    },
    { path: '.gitignore', text: '.dart_tool/\nbuild/\n.env\n' },
    { path: '.env', text: `SUPABASE_URL=https://abcdefghijklmnop.supabase.co\nSUPABASE_ANON_KEY=${anon}\nOPENAI_API_KEY=${openai}\n`, tracked: false, ignored: true },
    {
      path: 'lib/main.dart',
      text: `import 'package:flutter/material.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'screens/home.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await dotenv.load(fileName: '.env');
  await Supabase.initialize(url: dotenv.env['SUPABASE_URL']!, anonKey: dotenv.env['SUPABASE_ANON_KEY']!);
  runApp(const SnapChefApp());
}

class SnapChefApp extends StatelessWidget {
  const SnapChefApp({super.key});
  @override
  Widget build(BuildContext context) => const MaterialApp(home: HomeScreen());
}
`,
    },
    {
      path: 'lib/services/recipe_ai.dart',
      text: `import 'package:google_generative_ai/google_generative_ai.dart';

final model = GenerativeModel(model: 'gemini-2.5-flash', apiKey: '${gemini}');

Future<String> recipeFromPhoto(List<int> bytes) async {
  final res = await model.generateContent([Content.multi([TextPart('What can I cook with this?'), DataPart('image/jpeg', bytes as dynamic)])]);
  return res.text ?? '';
}
`,
    },
    {
      path: 'lib/services/auth_service.dart',
      text: `import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:google_sign_in/google_sign_in.dart';

class AuthService {
  final supabase = Supabase.instance.client;

  Future<void> signUp(String email, String password) async {
    final res = await supabase.auth.signUp(email: email, password: password);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('access_token', res.session!.accessToken);
    print('logged in, token: \${res.session!.accessToken}');
  }

  Future<void> signInWithGoogle() async {
    final account = await GoogleSignIn.instance.authenticate();
    final auth = account.authentication;
    await supabase.auth.signInWithIdToken(provider: OAuthProvider.google, idToken: auth.idToken!);
  }
}
`,
    },
    {
      path: 'lib/services/api.dart',
      text: `import 'dart:io';
import 'package:http/io_client.dart';

IOClient makeClient() {
  final client = HttpClient()
    ..badCertificateCallback = (X509Certificate cert, String host, int port) => true;
  return IOClient(client);
}
`,
    },
    {
      path: 'lib/screens/paywall.dart',
      text: `import 'package:flutter/material.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:shared_preferences/shared_preferences.dart';

class Paywall extends StatefulWidget {
  const Paywall({super.key});
  @override
  State<Paywall> createState() => _PaywallState();
}

class _PaywallState extends State<Paywall> {
  bool isPremium = false;

  @override
  void initState() {
    super.initState();
    InAppPurchase.instance.purchaseStream.listen((purchases) async {
      for (final p in purchases) {
        if (p.status == PurchaseStatus.purchased) {
          final prefs = await SharedPreferences.getInstance();
          await prefs.setBool('is_premium', true);
          setState(() => isPremium = true);
          await InAppPurchase.instance.completePurchase(p);
        }
      }
    });
  }

  @override
  Widget build(BuildContext context) => const Placeholder();
}
`,
    },
    {
      path: 'lib/screens/home.dart',
      text: `import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});
  Future<void> snap() async {
    final photo = await ImagePicker().pickImage(source: ImageSource.camera);
  }
  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(child: ElevatedButton(onPressed: snap, child: const Text('Snap your fridge'))),
        bottomNavigationBar: TextButton(onPressed: () => launchUrl(Uri.parse('https://snapchef.app/privacy')), child: const Text('Privacy policy')),
      );
}
`,
    },
    {
      path: 'android/app/build.gradle.kts',
      text: `plugins {
    id("com.android.application")
    id("kotlin-android")
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.example.snap_chef"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.example.snap_chef"
        minSdk = flutter.minSdkVersion
        targetSdk = 34
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    buildTypes {
        release {
            // TODO: Add your own signing config for the release build.
            // Signing with the debug keys for now, so \`flutter run --release\` works.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}
`,
    },
    {
      path: 'android/app/src/main/AndroidManifest.xml',
      text: `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application
        android:label="snap_chef"
        android:name="\${applicationName}"
        android:usesCleartextTraffic="true"
        android:icon="@mipmap/ic_launcher">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTop">
            <intent-filter>
                <action android:name="android.intent.action.MAIN"/>
                <category android:name="android.intent.category.LAUNCHER"/>
            </intent-filter>
        </activity>
        <provider
            android:name=".RecipeProvider"
            android:authorities="com.example.snap_chef.recipes"
            android:exported="true" />
    </application>
</manifest>
`,
    },
    {
      path: 'ios/Runner/Info.plist',
      text: `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>CFBundleDisplayName</key>
	<string>Snap Chef</string>
	<key>CFBundleIdentifier</key>
	<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
	<key>NSAppTransportSecurity</key>
	<dict>
		<key>NSAllowsArbitraryLoads</key>
		<true/>
	</dict>
</dict>
</plist>
`,
    },
    { path: 'ios/Runner.xcodeproj/project.pbxproj', text: 'PRODUCT_BUNDLE_IDENTIFIER = com.example.snapChef;\n' },
    { path: 'ios/Runner/AppDelegate.swift', text: 'import Flutter\nimport UIKit\n\n@main\n@objc class AppDelegate: FlutterAppDelegate {}\n' },
    {
      path: 'supabase/migrations/20261201_init.sql',
      text: `create table public.profiles (\n  id uuid primary key references auth.users,\n  name text,\n  is_premium boolean default false\n);\n\ncreate table public.saved_recipes (\n  id bigint generated always as identity primary key,\n  user_id uuid references auth.users,\n  title text\n);\nalter table public.saved_recipes enable row level security;\ncreate policy "own recipes" on public.saved_recipes for all using (auth.uid() = user_id);\n`,
    },
  ];
  return { name: 'snap-chef (Flutter example)', files, gitKnown: false, source: 'sample' };
}
