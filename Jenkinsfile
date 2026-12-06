// Ek hi Jenkinsfile Windows aur Linux dono par chalti hai:
// Windows par 'bat' use hota hai, Linux par 'sh'.
def run(String cmd) {
    if (isUnix()) {
        sh cmd
    } else {
        bat cmd
    }
}

pipeline {
    agent any

    options {
        disableConcurrentBuilds()
    }

    stages {
        stage('Checkout') {
            steps {
                // GitHub se latest code
                checkout scm
            }
        }

        stage('Build Images') {
            steps {
                // backend aur frontend ki Docker images build hoti hain
                script { run('docker compose build') }
            }
        }

        stage('Deploy Containers') {
            steps {
                // 4 containers start / update hote hain (db, redis, backend, frontend)
                script { run('docker compose up -d --remove-orphans') }
            }
        }

        stage('Health Check') {
            steps {
                script {
                    run('docker compose ps')
                    // App ko start hone ka time do, phir API check karo
                    retry(8) {
                        sleep(time: 8, unit: 'SECONDS')
                        run('curl -f http://localhost:8081/api/health')
                    }
                }
            }
        }
    }

    post {
        success {
            echo 'BUILD SUCCESS: the app is running at http://localhost:8081'
        }
        failure {
            echo 'BUILD FAILED: see the container logs below'
            script { run('docker compose logs --tail=50') }
        }
    }
}
